// The device's own application data (plan 15.3 step 1), kept in IndexedDB so child mode works offline.
// It holds only what a linked child device may already read: today's plan with its reviewed content,
// the child's routines and the child's nickname and theme, plus the outbox of changes not yet uploaded.
// Never adult notes, observations, goals or safety records. Everything is cleared when the device is
// unlinked or another account signs in.

export interface KeyValueStore {
  get<T>(key: string): Promise<T | undefined>;
  set(key: string, value: unknown): Promise<void>;
  clear(): Promise<void>;
}

const dbName = 'focusquest';
const storeName = 'device';

function request<T>(r: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

function indexedDbStore(factory: IDBFactory): KeyValueStore {
  let opening: Promise<IDBDatabase> | null = null;
  const open = () => {
    opening ??= new Promise<IDBDatabase>((resolve, reject) => {
      const r = factory.open(dbName, 1);
      r.onupgradeneeded = () => r.result.createObjectStore(storeName);
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => {
        opening = null;
        reject(r.error);
      };
    });
    return opening;
  };
  const run = async <T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>) => {
    const db = await open();
    return request(fn(db.transaction(storeName, mode).objectStore(storeName)));
  };
  return {
    get: async <T>(key: string) => (await run('readonly', (s) => s.get(key))) as T | undefined,
    set: async (key, value) => {
      await run('readwrite', (s) => s.put(value, key));
    },
    clear: async () => {
      await run('readwrite', (s) => s.clear());
    },
  };
}

// Used where IndexedDB is missing (tests, some private browsing modes): the data lasts for this page only.
export function memoryStore(): KeyValueStore {
  const data = new Map<string, unknown>();
  return {
    get: async <T>(key: string) => structuredClone(data.get(key)) as T | undefined,
    set: async (key, value) => {
      data.set(key, structuredClone(value));
    },
    clear: async () => {
      data.clear();
    },
  };
}

export const defaultStore = (): KeyValueStore =>
  typeof indexedDB === 'undefined' ? memoryStore() : indexedDbStore(indexedDB);

// The local calendar day on this device. Only used to decide whether a saved copy of "today" is still
// today's; the server decides the family's day for everything that counts.
export const deviceDay = (now = new Date()) =>
  `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
