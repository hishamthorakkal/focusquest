import { vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
export type Row = Record<string, unknown>;
type RpcResult = { data: unknown; error: { code: string; message: string } | null };

// What supabase-js returns when the request never reaches the server.
const unreachable = { data: null, error: { code: '', message: 'TypeError: Failed to fetch' } };

// A supabase-js stand-in: table reads answer from rows (eq filters applied); RPCs answer from handlers.
// Set net.up to false to make every request fail as if the device were offline.
export function fakeClient({
  who = 'owner' as 'owner' | 'device',
  tables = {} as Record<string, Row[]>,
  rpcs = {} as Record<string, (args: Record<string, unknown>) => unknown>,
  net = { up: true },
} = {}) {
  const session =
    who === 'device'
      ? { user: { id: 'dev', is_anonymous: true } }
      : { user: { id: 'me', email: 'parent@example.test', is_anonymous: false } };
  const from = vi.fn((table: string) => {
    const filters: [string, unknown][] = [];
    const rows = () => (tables[table] ?? []).filter((r) => filters.every(([k, v]) => r[k] === v));
    const query = {
      select: () => query,
      eq: (column: string, value: unknown) => (filters.push([column, value]), query),
      gte: () => query,
      order: () => query,
      maybeSingle: async () => (net.up ? { data: rows()[0] ?? null, error: null } : unreachable),
      then: (resolve: (value: unknown) => void) => resolve(net.up ? { data: rows(), error: null } : unreachable),
    };
    return query;
  });
  const rpc = vi.fn(async (name: string, args: Record<string, unknown> = {}): Promise<RpcResult> => {
    if (!net.up) return unreachable;
    if (name === 'child_guardians') return { data: [{ parent_id: 'me', role: 'owner', email: 'parent@example.test', is_me: true }], error: null };
    const handler = rpcs[name];
    if (!handler) return { data: null, error: null };
    const out = handler(args);
    return out && typeof out === 'object' && 'error' in (out as object) ? (out as RpcResult) : { data: out, error: null };
  });
  const auth = {
    getSession: vi.fn(async () => ({ data: { session } })),
    onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe: vi.fn() } } })),
    signOut: vi.fn(async () => ({ error: null })),
  };
  return { client: { auth, rpc, from } as unknown as SupabaseClient, rpc, tables, net };
}
