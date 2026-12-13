// The minimal outbox of plan 15.3 step 2: changes made on a child device that could not be uploaded yet.
// Every entry carries its own event id, so sending one twice is harmless: the server returns the
// existing result. Entries are sent in the order they were made.

export type OutboxRpc = 'record_activity' | 'record_routine_step' | 'record_feeling';

export interface OutboxEntry {
  id: string;
  rpc: OutboxRpc;
  args: Record<string, unknown>;
  queuedAt: string;
}

export interface RpcError {
  code?: string;
  message?: string;
}

export type SendResult = { data: unknown } | { error: RpcError };

// What to do with a failed upload:
//   retry   the server was not reached, or could not answer just now; keep it and try again later
//   reject  the server read the change and refused it (access revoked, too old, a limit); drop it
// Postgres error classes that mean "try later": connection (08), transaction rollback (40),
// insufficient resources (53), operator intervention such as a timeout (57) and system errors (58).
// PostgREST's own errors (PGRST...) are about the request reaching the database at all, so they retry.
export function classify(error: RpcError): 'retry' | 'reject' {
  const code = error.code ?? '';
  if (!/^[0-9A-Z]{5}$/.test(code)) return 'retry';
  if (/^(08|40|53|57|58)/.test(code)) return 'retry';
  return 'reject';
}

export interface FlushOutcome {
  remaining: OutboxEntry[];
  sent: number;
  rejected: number;
}

// Sends entries in order and stops at the first one that has to wait, so later changes never overtake
// earlier ones (an untick must not arrive before its tick).
export async function flush(entries: OutboxEntry[], send: (entry: OutboxEntry) => Promise<SendResult>): Promise<FlushOutcome> {
  let sent = 0;
  let rejected = 0;
  for (const [i, entry] of entries.entries()) {
    let result: SendResult;
    try {
      result = await send(entry);
    } catch {
      result = { error: {} };
    }
    if ('error' in result && result.error) {
      if (classify(result.error) === 'retry') return { remaining: entries.slice(i), sent, rejected };
      rejected++;
    } else {
      sent++;
    }
  }
  return { remaining: [], sent, rejected };
}
