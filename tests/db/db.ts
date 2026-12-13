import { readFileSync, readdirSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';

// One small interface over two databases:
//   * DATABASE_URL set (CI): the real local Supabase Postgres, with migrations applied by the Supabase CLI.
//   * otherwise: PGlite in-process, with a stub of Supabase's auth schema and the migrations applied here.
export interface Db {
  exec(sql: string): Promise<void>;
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  close(): Promise<void>;
  kind: 'pglite' | 'postgres';
}

const root = join(import.meta.dirname, '..', '..');

export async function openDb(): Promise<Db> {
  const url = process.env.DATABASE_URL;
  if (url) {
    const { default: pg } = await import('pg');
    const client = new pg.Client({ connectionString: url });
    await client.connect();
    return {
      kind: 'postgres',
      exec: async (sql) => void (await client.query(sql)),
      query: async (sql, params) => (await client.query(sql, params)).rows,
      close: () => client.end(),
    };
  }

  const { PGlite } = await import('@electric-sql/pglite');
  const db = new PGlite();
  await db.exec(readFileSync(join(root, 'tests', 'db', 'supabase-auth-stub.sql'), 'utf8'));
  const dir = join(root, 'supabase', 'migrations');
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
    await db.exec(readFileSync(join(dir, file), 'utf8'));
  }
  return {
    kind: 'pglite',
    exec: async (sql) => void (await db.exec(sql)),
    query: async (sql, params) => (await db.query(sql, params)).rows as never,
    close: () => db.close(),
  };
}

export async function createUser(db: Db, { anonymous = false } = {}) {
  const id = randomUUID();
  await db.query('insert into auth.users (id, email, is_anonymous) values ($1, $2, $3)', [
    id,
    anonymous ? null : emailOf(id),
    anonymous,
  ]);
  return id;
}

// signedInSecondsAgo: when this session last signed in with a password (the JWT amr claim).
export type Actor = { user: string; anonymous?: boolean; signedInSecondsAgo?: number } | 'signed-out';

export const emailOf = (user: string) => `${user}@example.test`;

// Runs fn as a client would: as the anon role when signed out, or the authenticated role with JWT claims.
export async function as<T>(db: Db, actor: Actor, fn: () => Promise<T>): Promise<T> {
  await db.exec('begin');
  try {
    if (actor === 'signed-out') {
      await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ role: 'anon' })]);
      await db.exec('set local role anon');
    } else {
      const anonymous = actor.anonymous ?? false;
      const signedInAt = Math.floor(Date.now() / 1000) - (actor.signedInSecondsAgo ?? 60);
      // Shaped like Supabase's access token claims (docs: Auth > JWT Claims Reference).
      const claims = {
        sub: actor.user,
        role: 'authenticated',
        is_anonymous: anonymous,
        email: anonymous ? '' : emailOf(actor.user),
        amr: [{ method: anonymous ? 'anonymous' : 'password', timestamp: signedInAt }],
      };
      await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify(claims)]);
      await db.exec('set local role authenticated');
    }
    const result = await fn();
    await db.exec('commit');
    return result;
  } catch (error) {
    await db.exec('rollback');
    throw error;
  }
}

// The Postgres error code of a rejected call, for asserting why something was refused.
export async function errorCode(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    return (error as { code?: string }).code ?? 'unknown';
  }
  return 'no error';
}
