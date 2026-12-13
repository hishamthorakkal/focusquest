import { useEffect, useId, useState } from 'react';
import { Link, Navigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Page, PageTitle } from '../../components/ui';
import { useAuth } from '../auth/AuthProvider';
import { Message, Unavailable, input, textLink } from '../auth/AuthScreens';
import {
  maxRoutineSteps,
  routineNames,
  routineStepCodes,
  routineSteps,
  starterRoutines,
  type ChildRoutine,
  type RoutineName,
  type RoutineStep,
} from './codes';

const smallButton = 'min-h-12 rounded-xl border-2 border-primary bg-white px-4 font-semibold disabled:opacity-50';
const primaryButton = 'min-h-12 rounded-xl bg-primary px-4 font-semibold text-primary-ink disabled:opacity-50';

interface Draft {
  id: string | null;
  version: number | null;
  name: RoutineName;
  steps: RoutineStep[];
}

// The family's own routines for one child (plan sections 5 and 15.2). Any of the child's adults can
// edit; each save names the version it started from, so two adults never overwrite each other unseen.
export function ParentRoutines() {
  const { t } = useTranslation();
  const { childId = '' } = useParams();
  const { client, session, adult, loading } = useAuth();
  const [nickname, setNickname] = useState<string | null | undefined>(undefined);
  const [routines, setRoutines] = useState<ChildRoutine[]>([]);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [notice, setNotice] = useState<{ kind: 'error' | 'info'; text: string } | null>(null);
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    if (!client || !adult) return;
    let active = true;
    void (async () => {
      const found = await client.from('child_profiles').select('nickname').eq('id', childId).maybeSingle();
      if (!active) return;
      if (found.error || !found.data) return setNickname(null);
      const list = await client.rpc('todays_routines', { p_child: childId });
      if (!active) return;
      setRoutines((list.data as ChildRoutine[] | null) ?? []);
      setNickname((found.data as { nickname: string }).nickname);
    })();
    return () => {
      active = false;
    };
  }, [client, adult, childId, refresh]);

  if (!client) return <Unavailable />;
  if (loading) return null;
  if (!adult || !session) return <Navigate to="/signin" replace state={{ from: `/account/child/${childId}/routines` }} />;
  if (nickname === undefined) return null;
  if (nickname === null) return <Navigate to="/account" replace />;

  const reload = () => setRefresh((n) => n + 1);

  const save = async (d: Draft) => {
    const { error } = await client.rpc('save_child_routine', {
      p_routine: d.id,
      p_child: childId,
      p_name: d.name,
      p_steps: d.steps,
      p_version: d.version,
    });
    if (error) {
      if (error.code === 'P0007') {
        setDraft(null);
        setNotice({ kind: 'error', text: t('parentRoutines.changedElsewhere') });
        reload();
      } else {
        setNotice({ kind: 'error', text: t(error.code === 'P0001' ? 'parentRoutines.tooMany' : 'auth.tryLater') });
      }
      return;
    }
    setDraft(null);
    setNotice({ kind: 'info', text: t('parentRoutines.saved') });
    reload();
  };

  const remove = async (r: ChildRoutine) => {
    const { error } = await client.rpc('delete_child_routine', { p_routine: r.id });
    setNotice(error ? { kind: 'error', text: t('auth.tryLater') } : { kind: 'info', text: t('parentRoutines.deleted') });
    reload();
  };

  if (draft) {
    return (
      <Page>
        <Editor draft={draft} onCancel={() => setDraft(null)} onSave={(d) => void save(d)} />
        {notice?.kind === 'error' && <Message kind="error">{notice.text}</Message>}
      </Page>
    );
  }

  return (
    <Page>
      <PageTitle>{t('parentRoutines.title', { name: nickname })}</PageTitle>
      <p className="text-lg">{t('parentRoutines.intro')}</p>
      {notice && <Message kind={notice.kind}>{notice.text}</Message>}
      {routines.length === 0 && <p className="text-lg">{t('parentRoutines.none')}</p>}
      {routines.map((r) => (
        <article key={r.id} aria-label={t(`routines.names.${r.name}`)} className="flex flex-col gap-3 rounded-xl bg-white p-4">
          <h2 className="text-xl font-bold">{t(`routines.names.${r.name}`)}</h2>
          <ol className="flex flex-col gap-1">
            {r.steps.map((s) => (
              <li key={s}>
                <span aria-hidden="true">{routineSteps[s]} </span>
                {t(`routines.codes.${s}`)}
              </li>
            ))}
          </ol>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={smallButton} onClick={() => setDraft({ id: r.id, version: r.version, name: r.name, steps: r.steps })}>
              {t('parentRoutines.edit')}
            </button>
            <Link to={`/account/child/${childId}/routines/${r.id}/print`} className={`${smallButton} flex items-center`}>
              {t('parentRoutines.print')}
            </Link>
            <button type="button" className={smallButton} onClick={() => void remove(r)}>
              {t('parentRoutines.delete')}
            </button>
          </div>
        </article>
      ))}
      <NewRoutine onStart={(name) => setDraft({ id: null, version: null, name, steps: starterRoutines[name] })} />
      <Link to={`/account/child/${childId}`} className={textLink}>
        {t('plan.backToChild', { name: nickname })}
      </Link>
    </Page>
  );
}

function NewRoutine({ onStart }: { onStart: (name: RoutineName) => void }) {
  const { t } = useTranslation();
  const id = useId();
  const [name, setName] = useState<RoutineName>('morning');
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-2xl font-bold">{t('parentRoutines.addTitle')}</h2>
      <label htmlFor={id} className="text-lg font-semibold">
        {t('parentRoutines.which')}
      </label>
      <select id={id} value={name} onChange={(e) => setName(e.target.value as RoutineName)} className={input}>
        {routineNames.map((n) => (
          <option key={n} value={n}>
            {t(`routines.names.${n}`)}
          </option>
        ))}
      </select>
      <button type="button" className={primaryButton} onClick={() => onStart(name)}>
        {t('parentRoutines.startFromTemplate')}
      </button>
    </section>
  );
}

function Editor({ draft, onSave, onCancel }: { draft: Draft; onSave: (d: Draft) => void; onCancel: () => void }) {
  const { t } = useTranslation();
  const nameId = useId();
  const addId = useId();
  const [d, setD] = useState(draft);
  const unused = routineStepCodes.filter((s) => !d.steps.includes(s));
  const [toAdd, setToAdd] = useState<RoutineStep>(unused[0] ?? 'wake');
  const move = (i: number, by: -1 | 1) =>
    setD((x) => {
      const steps = [...x.steps];
      [steps[i], steps[i + by]] = [steps[i + by]!, steps[i]!];
      return { ...x, steps };
    });
  const addable = unused.includes(toAdd) ? toAdd : unused[0];

  return (
    <>
      <PageTitle>{draft.id ? t('parentRoutines.editTitle') : t('parentRoutines.addTitle')}</PageTitle>
      <label htmlFor={nameId} className="text-lg font-semibold">
        {t('parentRoutines.which')}
      </label>
      <select id={nameId} value={d.name} onChange={(e) => setD({ ...d, name: e.target.value as RoutineName })} className={input}>
        {routineNames.map((n) => (
          <option key={n} value={n}>
            {t(`routines.names.${n}`)}
          </option>
        ))}
      </select>
      <h2 className="text-xl font-bold">{t('parentRoutines.steps', { count: d.steps.length, max: maxRoutineSteps })}</h2>
      <ol className="flex flex-col gap-2">
        {d.steps.map((s, i) => {
          const label = t(`routines.codes.${s}`);
          return (
            <li key={s} className="flex flex-wrap items-center gap-2 rounded-xl bg-white p-3">
              <span className="flex-1 text-lg">
                <span aria-hidden="true">{routineSteps[s]} </span>
                {label}
              </span>
              <button type="button" className={smallButton} disabled={i === 0} onClick={() => move(i, -1)} aria-label={t('parentRoutines.moveUp', { step: label })}>
                ↑
              </button>
              <button
                type="button"
                className={smallButton}
                disabled={i === d.steps.length - 1}
                onClick={() => move(i, 1)}
                aria-label={t('parentRoutines.moveDown', { step: label })}
              >
                ↓
              </button>
              <button
                type="button"
                className={smallButton}
                disabled={d.steps.length === 1}
                onClick={() => setD({ ...d, steps: d.steps.filter((x) => x !== s) })}
                aria-label={t('parentRoutines.remove', { step: label })}
              >
                ✕
              </button>
            </li>
          );
        })}
      </ol>
      {addable && d.steps.length < maxRoutineSteps && (
        <div className="flex flex-col gap-2">
          <label htmlFor={addId} className="text-lg font-semibold">
            {t('parentRoutines.addStep')}
          </label>
          <div className="flex gap-2">
            <select id={addId} value={addable} onChange={(e) => setToAdd(e.target.value as RoutineStep)} className={input}>
              {unused.map((s) => (
                <option key={s} value={s}>
                  {routineSteps[s]} {t(`routines.codes.${s}`)}
                </option>
              ))}
            </select>
            <button type="button" className={primaryButton} onClick={() => setD({ ...d, steps: [...d.steps, addable] })}>
              {t('parentRoutines.add')}
            </button>
          </div>
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <button type="button" className={primaryButton} onClick={() => onSave(d)}>
          {t('parentRoutines.save')}
        </button>
        <button type="button" className={smallButton} onClick={onCancel}>
          {t('parentRoutines.cancel')}
        </button>
      </div>
    </>
  );
}
