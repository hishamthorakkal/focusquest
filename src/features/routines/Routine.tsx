import { useEffect, useState } from 'react';
import { useOutletContext } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { demoRoutineSteps } from '../../demo/fixtures';
import { BigButton, Page, PageTitle } from '../../components/ui';
import { CoinsEarned } from '../rewards/CoinsEarned';
import { todayKey } from '../rewards/RewardsProvider';
import { useAuth } from '../auth/AuthProvider';
import { useServerCoins } from '../child/ChildScreens';
import { useSync } from '../sync/SyncProvider';
import type { LinkedChild } from '../devices/useLinkedChild';
import { routineSteps, type ChildRoutine, type RoutineStep } from './codes';

const stepLabel = 'flex min-h-16 cursor-pointer items-center gap-4 rounded-2xl border-2 border-primary bg-white px-5 py-4 text-xl font-semibold';
const checkbox = 'size-8 accent-[var(--fq-primary)]';

export function Routine() {
  const linked = useOutletContext<LinkedChild | undefined>();
  if (linked?.state === 'linked' || linked?.state === 'offline') return <FamilyRoutines />;
  return <DemoRoutine />;
}

// A visual checklist. Steps can be ticked in any order and unticked; nothing is lost for leaving steps undone.
function DemoRoutine() {
  const { t } = useTranslation();
  const [done, setDone] = useState<ReadonlySet<string>>(new Set());
  const toggle = (id: string) =>
    setDone((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <Page>
      <PageTitle>{t('routines.title')}</PageTitle>
      <ul className="flex flex-col gap-3">
        {demoRoutineSteps.map((id) => (
          <li key={id}>
            <label className={stepLabel}>
              <input type="checkbox" checked={done.has(id)} onChange={() => toggle(id)} className={checkbox} />
              {t(`routines.steps.${id}`)}
            </label>
          </li>
        ))}
      </ul>
      <p role="status" className="text-xl font-bold">
        {done.size === demoRoutineSteps.length ? t('routines.allDone') : ''}
      </p>
      {/* Once earned, coins stay earned even if a step is unticked afterwards (plan 13.1). */}
      {done.size === demoRoutineSteps.length && (
        <CoinsEarned event={{ kind: 'routineCompleted', key: `routine:morning:${todayKey()}` }} />
      )}
    </Page>
  );
}

// The routines the child's adults set up, with today's ticks from the server.
// A copy is kept on the device, so the checklist still opens and ticks offline (plan 15.3).
function FamilyRoutines() {
  const { t } = useTranslation();
  const { client } = useAuth();
  const { readCache, writeCache, refreshKey, pending } = useSync();
  const [routines, setRoutines] = useState<ChildRoutine[] | 'error' | undefined>(undefined);
  const [openId, setOpenId] = useState<string | null>(null);
  // Ticks still waiting to upload would be missing from the server's answer, so the device's copy wins
  // until the outbox is empty.
  const waiting = pending > 0;

  useEffect(() => {
    if (!client) return;
    let active = true;
    void (async () => {
      const { data, error } = await client.rpc('todays_routines').then(
        (r) => r,
        () => ({ data: null, error: {} }),
      );
      const saved = await readCache<ChildRoutine[]>('routines');
      if (error || (waiting && saved)) {
        if (active) setRoutines(saved ?? 'error');
        return;
      }
      const list = (data as ChildRoutine[] | null) ?? [];
      void writeCache('routines', list);
      if (active) setRoutines(list);
    })();
    return () => {
      active = false;
    };
  }, [client, readCache, writeCache, refreshKey, waiting]);

  if (routines === undefined) return null;
  const open = routines !== 'error' ? (routines.find((r) => r.id === openId) ?? (routines.length === 1 ? routines[0] : undefined)) : undefined;

  if (open) {
    return (
      <Checklist
        routine={open}
        onChange={(done) =>
          setRoutines((list) => {
            if (!Array.isArray(list)) return list;
            const next = list.map((r) => (r.id === open.id ? { ...r, done } : r));
            void writeCache('routines', next);
            return next;
          })
        }
      />
    );
  }

  return (
    <Page>
      <PageTitle>{t('routines.myRoutines')}</PageTitle>
      {routines === 'error' && <p className="text-xl">{t('routines.couldNotLoad')}</p>}
      {routines !== 'error' && routines.length === 0 && <p className="text-xl">{t('routines.noneYet')}</p>}
      {routines !== 'error' &&
        routines.map((r) => (
          <BigButton key={r.id} onClick={() => setOpenId(r.id)} variant={r.done.length === r.steps.length ? 'secondary' : 'primary'}>
            {t(`routines.names.${r.name}`)}
            {r.done.length === r.steps.length && <span className="text-lg font-semibold">({t('routines.allTicked')})</span>}
          </BigButton>
        ))}
    </Page>
  );
}

function Checklist({ routine, onChange }: { routine: ChildRoutine; onChange: (done: RoutineStep[]) => void }) {
  const { t } = useTranslation();
  const { submit } = useSync();
  const server = useServerCoins();
  const [earned, setEarned] = useState<number | null>(null);
  const done = new Set(routine.done);
  const complete = routine.steps.every((s) => done.has(s));

  const toggle = async (step: RoutineStep) => {
    const nowDone = !done.has(step);
    // Show the tick at once; the server's answer then becomes the truth. Offline, the tick waits in
    // the outbox and stays on screen.
    onChange(nowDone ? [...routine.done, step] : routine.done.filter((s) => s !== step));
    const sent = await submit('record_routine_step', {
      p_event: crypto.randomUUID(),
      p_routine: routine.id,
      p_step: step,
      p_done: nowDone,
      p_client_time: new Date().toISOString(),
    });
    if (sent.status !== 'sent' || !sent.data) return;
    const result = sent.data as { done: RoutineStep[]; completed: boolean; coins: number; earnedNow: boolean };
    onChange(result.done);
    if (result.earnedNow) {
      setEarned(result.coins);
      server?.refresh();
    }
  };

  return (
    <Page>
      <PageTitle>{t(`routines.names.${routine.name}`)}</PageTitle>
      <ul className="flex flex-col gap-3">
        {routine.steps.map((step) => (
          <li key={step}>
            <label className={stepLabel}>
              <input type="checkbox" checked={done.has(step)} onChange={() => void toggle(step)} className={checkbox} />
              <span aria-hidden="true" className="text-3xl">
                {routineSteps[step]}
              </span>
              {t(`routines.codes.${step}`)}
            </label>
          </li>
        ))}
      </ul>
      <div role="status" className="flex flex-col gap-2 text-xl font-bold">
        {complete && <p>{t('routines.allDone')}</p>}
        {earned !== null && (
          <p className="rounded-2xl bg-accent px-5 py-4">
            <span aria-hidden="true">🪙 </span>
            {t('rewards.earnedNow', { count: earned })}
          </p>
        )}
      </div>
    </Page>
  );
}
