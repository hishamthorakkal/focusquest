import { describe, expect, it, vi } from 'vitest';
import { classify, flush, type OutboxEntry, type SendResult } from '../../src/features/sync/outbox';
import { memoryStore } from '../../src/features/sync/localStore';

const entry = (id: string): OutboxEntry => ({ id, rpc: 'record_feeling', args: { p_id: id }, queuedAt: '2026-12-13T10:00:00Z' });

describe('classify', () => {
  it('keeps changes the server never saw or could not handle just now', () => {
    for (const code of [undefined, '', 'PGRST301', 'PGRST202', '08006', '40001', '53300', '57014', '58000']) {
      expect(classify({ code }), String(code)).toBe('retry');
    }
  });

  it('drops changes the server read and refused', () => {
    for (const code of ['42501', '22023', '23514', 'P0001', '55000']) expect(classify({ code }), code).toBe('reject');
  });
});

describe('flush', () => {
  it('sends in order, drops refused changes and stops at the first that has to wait', async () => {
    const answers: Record<string, SendResult> = {
      a: { data: null },
      b: { error: { code: '42501' } },
      c: { error: { code: '' } },
      d: { data: null },
    };
    const send = vi.fn(async (e: OutboxEntry) => answers[e.id]!);
    const out = await flush(['a', 'b', 'c', 'd'].map(entry), send);
    expect(send.mock.calls.map(([e]) => e.id)).toEqual(['a', 'b', 'c']);
    expect(out).toEqual({ remaining: [entry('c'), entry('d')], sent: 1, rejected: 1 });
  });

  it('treats a request that throws as not sent', async () => {
    const out = await flush([entry('a')], async () => {
      throw new TypeError('Failed to fetch');
    });
    expect(out.remaining).toEqual([entry('a')]);
  });
});

describe('memory store', () => {
  it('keeps copies, so a caller changing its object later does not change what was saved', async () => {
    const store = memoryStore();
    const list = [entry('a')];
    await store.set('outbox', list);
    list.push(entry('b'));
    expect(await store.get('outbox')).toEqual([entry('a')]);
    await store.clear();
    expect(await store.get('outbox')).toBeUndefined();
  });
});
