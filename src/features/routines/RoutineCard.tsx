import { useEffect, useState } from 'react';
import { Link, Navigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../auth/AuthProvider';
import { Unavailable, textLink } from '../auth/AuthScreens';
import { routineSteps, starterRoutines, type ChildRoutine, type RoutineName, type RoutineStep } from './codes';

// A printable picture card for the fridge or the school bag (plan sections 5 and 13): big pictures, one
// step per row, an empty box to tick with a pencil. No screen needed once printed.
export function PrintableCard({ name, steps, backTo }: { name: RoutineName; steps: RoutineStep[]; backTo: string }) {
  const { t } = useTranslation();
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-4 px-4 py-6 print:max-w-none print:p-0">
      <div className="flex flex-wrap gap-3 print:hidden">
        <button
          type="button"
          onClick={() => window.print()}
          className="min-h-12 rounded-xl bg-primary px-5 text-lg font-semibold text-primary-ink"
        >
          {t('card.print')}
        </button>
        <Link to={backTo} className={`${textLink} self-center`}>
          {t('card.back')}
        </Link>
      </div>
      <p className="print:hidden">{t('card.tip')}</p>
      <article className="rounded-3xl border-4 border-primary bg-white p-6 print:border-black">
        <h1 className="mb-4 text-4xl font-bold">{t(`routines.names.${name}`)}</h1>
        <ol className="flex flex-col gap-3">
          {steps.map((s, i) => (
            <li key={s} className="flex items-center gap-4 rounded-2xl border-2 border-primary/40 p-3 text-2xl font-semibold print:break-inside-avoid print:border-black">
              <span className="w-8 text-center">{i + 1}</span>
              <span aria-hidden="true" className="text-5xl">
                {routineSteps[s]}
              </span>
              <span className="flex-1">{t(`routines.codes.${s}`)}</span>
              <span aria-hidden="true" className="size-10 rounded-lg border-4 border-primary print:border-black" />
            </li>
          ))}
        </ol>
      </article>
    </main>
  );
}

// The card for one of the family's routines.
export function RoutineCardPage() {
  const { childId = '', routineId = '' } = useParams();
  const { client, adult, loading } = useAuth();
  const [routine, setRoutine] = useState<ChildRoutine | null | undefined>(undefined);

  useEffect(() => {
    if (!client || !adult) return;
    let active = true;
    void client.rpc('todays_routines', { p_child: childId }).then(({ data }) => {
      if (active) setRoutine(((data as ChildRoutine[] | null) ?? []).find((r) => r.id === routineId) ?? null);
    });
    return () => {
      active = false;
    };
  }, [client, adult, childId, routineId]);

  if (!client) return <Unavailable />;
  if (loading) return null;
  if (!adult) return <Navigate to="/signin" replace state={{ from: `/account/child/${childId}/routines/${routineId}/print` }} />;
  if (routine === undefined) return null;
  if (routine === null) return <Navigate to={`/account/child/${childId}/routines`} replace />;
  return <PrintableCard name={routine.name} steps={routine.steps} backTo={`/account/child/${childId}/routines`} />;
}

// The public demo's cards: the starter routines, no account needed.
export function DemoRoutineCard() {
  const { t } = useTranslation();
  const { name = 'morning' } = useParams();
  const known = (Object.keys(starterRoutines) as RoutineName[]).includes(name as RoutineName);
  if (!known) return <Navigate to="/parent/card/morning" replace />;
  return (
    <>
      <nav aria-label={t('card.otherCards')} className="mx-auto flex w-full max-w-2xl flex-wrap gap-3 px-4 pt-4 print:hidden">
        {(Object.keys(starterRoutines) as RoutineName[]).map((n) => (
          <Link key={n} to={`/parent/card/${n}`} aria-current={n === name ? 'page' : undefined} className={textLink}>
            {t(`routines.names.${n}`)}
          </Link>
        ))}
      </nav>
      <PrintableCard name={name as RoutineName} steps={starterRoutines[name as RoutineName]} backTo="/parent" />
    </>
  );
}
