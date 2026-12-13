import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useAuth } from '../auth/AuthProvider';
import { defaultStore, deviceDay, type KeyValueStore } from './localStore';
import { classify, flush, type OutboxEntry, type OutboxRpc, type SendResult } from './outbox';

export type CacheName = 'plan' | 'routines' | 'profile' | 'coins';

export type SubmitResult = { status: 'sent'; data: unknown } | { status: 'queued' } | { status: 'rejected'; code?: string };

interface SyncValue {
  // A child device session: only then is anything stored or queued.
  active: boolean;
  pending: number;
  oldestPending: string | null;
  // Whether the last attempt to reach the server worked.
  online: boolean;
  // Whether the browser promised not to clear this site's storage (null: unknown or not asked).
  persisted: boolean | null;
  // Changes whenever screens should fetch the canonical state again (plan 15.3 step 5).
  refreshKey: number;
  submit: (rpc: OutboxRpc, args: Record<string, unknown>) => Promise<SubmitResult>;
  flushNow: () => Promise<void>;
  readCache: <T>(name: CacheName) => Promise<T | undefined>;
  writeCache: (name: CacheName, value: unknown) => Promise<void>;
  forget: () => Promise<void>;
}

const inactive: SyncValue = {
  active: false,
  pending: 0,
  oldestPending: null,
  online: true,
  persisted: null,
  refreshKey: 0,
  submit: async () => ({ status: 'rejected' }),
  flushNow: async () => undefined,
  readCache: async () => undefined,
  writeCache: async () => undefined,
  forget: async () => undefined,
};

const SyncContext = createContext<SyncValue>(inactive);
export const useSync = () => useContext(SyncContext);

export function SyncProvider({ children, store: given }: { children: ReactNode; store?: KeyValueStore }) {
  const { client, session, device, loading } = useAuth();
  const [store] = useState(() => given ?? defaultStore());
  const userId = client && device && session ? session.user.id : null;
  const [queue, setQueue] = useState<OutboxEntry[]>([]);
  const queueRef = useRef<OutboxEntry[]>([]);
  const [online, setOnline] = useState(true);
  const [persisted, setPersisted] = useState<boolean | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const ready = useRef<Promise<void>>(new Promise(() => undefined));
  const flushing = useRef<Promise<void> | null>(null);

  const save = useCallback(
    async (next: OutboxEntry[]) => {
      queueRef.current = next;
      setQueue(next);
      await store.set('outbox', next).catch(() => undefined);
    },
    [store],
  );

  // The store belongs to one device identity. Data left by another one (an adult signed in on this
  // browser, the device was signed out, or linked afresh) is cleared before anything is read.
  useEffect(() => {
    if (loading) return;
    ready.current = (async () => {
      const owner = await store.get<string>('owner').catch(() => undefined);
      if (owner && owner !== userId) await store.clear().catch(() => undefined);
      let saved: OutboxEntry[] = [];
      if (userId) {
        if (owner === userId) saved = (await store.get<OutboxEntry[]>('outbox').catch(() => undefined)) ?? [];
        else await store.set('owner', userId).catch(() => undefined);
      }
      queueRef.current = saved;
      setQueue(saved);
    })();
  }, [store, userId, loading]);

  const send = useCallback(
    async (rpc: OutboxRpc, args: Record<string, unknown>): Promise<SendResult> => {
      try {
        const { data, error } = await client!.rpc(rpc, args);
        return error ? { error } : { data };
      } catch {
        return { error: {} };
      }
    },
    [client],
  );

  const flushNow = useCallback(
    (refetch = true) => {
      if (!client || !userId) return Promise.resolve();
      flushing.current ??= (async () => {
        await ready.current;
        const before = queueRef.current;
        if (before.length > 0) {
          const out = await flush(before, (e) => send(e.rpc, e.args));
          // Anything added while uploading stays queued after what is left.
          await save([...out.remaining, ...queueRef.current.slice(before.length)]);
          if (out.remaining.length > 0) return setOnline(false);
          refetch = true;
        }
        // Lets the child's adults see when this device last reached the server.
        const seen = await client.rpc('device_seen').then(
          ({ error }) => !error || classify(error) === 'reject',
          () => false,
        );
        setOnline(seen);
        if (seen && refetch) setRefreshKey((n) => n + 1);
      })().finally(() => {
        flushing.current = null;
      });
      return flushing.current;
    },
    [client, userId, save, send],
  );

  // Upload on app open and sign-in, when the connection returns and when the app comes back into view.
  // Not the Background Sync API, which iOS Safari lacks (plan 15.3 step 2).
  useEffect(() => {
    if (!userId) return;
    void flushNow(false);
    const again = () => void flushNow();
    const visible = () => document.visibilityState === 'visible' && again();
    const offline = () => setOnline(false);
    window.addEventListener('online', again);
    window.addEventListener('focus', again);
    window.addEventListener('offline', offline);
    document.addEventListener('visibilitychange', visible);
    return () => {
      window.removeEventListener('online', again);
      window.removeEventListener('focus', again);
      window.removeEventListener('offline', offline);
      document.removeEventListener('visibilitychange', visible);
    };
  }, [userId, flushNow]);

  // Browsers may clear a site's storage after a while without use; ask to keep it (plan risk register).
  useEffect(() => {
    if (!userId || !navigator.storage?.persist) return;
    let active = true;
    void (async () => {
      const already = await navigator.storage.persisted();
      const granted = already || (await navigator.storage.persist());
      if (active) setPersisted(granted);
    })().catch(() => undefined);
    return () => {
      active = false;
    };
  }, [userId]);

  const submit = useCallback(
    async (rpc: OutboxRpc, args: Record<string, unknown>): Promise<SubmitResult> => {
      if (!userId) return { status: 'rejected' };
      await ready.current;
      // With changes already waiting, a new one joins the end of the queue so the order is kept.
      if (queueRef.current.length === 0) {
        const result = await send(rpc, args);
        if (!('error' in result)) {
          setOnline(true);
          return { status: 'sent', data: result.data };
        }
        if (classify(result.error) === 'reject') return { status: 'rejected', code: result.error.code };
        setOnline(false);
      }
      const id = String(args.p_event ?? args.p_id ?? crypto.randomUUID());
      await save([...queueRef.current, { id, rpc, args, queuedAt: new Date().toISOString() }]);
      if (queueRef.current.length > 1) void flushNow();
      return { status: 'queued' };
    },
    [userId, send, save, flushNow],
  );

  const readCache = useCallback(
    async <T,>(name: CacheName) => {
      if (!userId) return undefined;
      await ready.current;
      const saved = await store.get<{ day: string; value: T }>(`cache:${name}`).catch(() => undefined);
      // A saved "today" from another day is no longer today's; the profile does not change by day.
      return saved && (name === 'profile' || name === 'coins' || saved.day === deviceDay()) ? saved.value : undefined;
    },
    [store, userId],
  );

  const writeCache = useCallback(
    async (name: CacheName, value: unknown) => {
      if (!userId) return;
      await ready.current;
      await store.set(`cache:${name}`, { day: deviceDay(), value }).catch(() => undefined);
    },
    [store, userId],
  );

  const forget = useCallback(async () => {
    await store.clear().catch(() => undefined);
    queueRef.current = [];
    setQueue([]);
  }, [store]);

  const value = useMemo<SyncValue>(
    () =>
      userId
        ? {
            active: true,
            pending: queue.length,
            oldestPending: queue[0]?.queuedAt ?? null,
            online,
            persisted,
            refreshKey,
            submit,
            flushNow: () => flushNow(),
            readCache,
            writeCache,
            forget,
          }
        : inactive,
    [userId, queue, online, persisted, refreshKey, submit, flushNow, readCache, writeCache, forget],
  );

  return <SyncContext.Provider value={value}>{children}</SyncContext.Provider>;
}
