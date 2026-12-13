import { useEffect, useId, useState, type FormEvent } from 'react';
import { Link, Navigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { Page, PageTitle } from '../../components/ui';
import { useAuth } from '../auth/AuthProvider';
import { Message, Unavailable, textLink } from '../auth/AuthScreens';
import {
  goalMoments,
  maxActiveGoals,
  metricCodes,
  metrics,
  observationContexts,
  type GoalMoment,
  type MetricCode,
  type ObservationContext,
} from './metrics';
import { goalReport, periodSize, windowDays, type Summary } from './report';

interface Goal {
  id: string;
  metric: MetricCode;
  moment: GoalMoment;
  target: number | null;
  status: 'active' | 'paused' | 'ended';
  version: number;
}

interface Observation {
  id: string;
  goal_id: string;
  observed_on: string;
  value: number;
  context: ObservationContext | null;
}

type Notice = { kind: 'error' | 'info'; text: string } | null;

const button = 'min-h-12 rounded-xl px-4 font-semibold';
const primary = `${button} bg-primary text-primary-ink disabled:opacity-60`;
const secondary = `${button} border-2 border-primary bg-white`;

export function formatValue(t: TFunction, metric: MetricCode, value: number): string {
  switch (metric) {
    case 'initiationMinutes':
    case 'screenMinutes':
      return t('progress.minutes', { count: value });
    case 'reminders':
      return t('progress.reminders', { count: value });
    case 'comfort':
      return Number.isInteger(value) ? t(`progress.comfort.${value}`) : t('progress.comfortBetween', { low: t(`progress.comfort.${Math.floor(value)}`), high: t(`progress.comfort.${Math.ceil(value)}`) });
    case 'comfortableEnding':
      return t(value === 1 ? 'progress.yes' : 'progress.no');
  }
}

function formatSummary(t: TFunction, metric: MetricCode, s: Summary) {
  return s.kind === 'days' ? t('progress.daysOf', { yes: s.yes, count: s.count }) : formatValue(t, metric, s.value);
}

export function dayLabel(iso: string, lang: 'en' | 'ml') {
  return new Intl.DateTimeFormat(lang === 'ml' ? 'ml-IN' : 'en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(
    new Date(`${iso}T00:00:00Z`),
  );
}

const daysBefore = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);

// The family's goals and quick observations (plan sections 5, 8 and 14), for adults only.
export function Progress() {
  const { t } = useTranslation();
  const { childId = '' } = useParams();
  const { client, session, adult, loading } = useAuth();
  const [nickname, setNickname] = useState<string | null | undefined>(undefined);
  const [goals, setGoals] = useState<Goal[]>([]);
  const [observations, setObservations] = useState<Observation[]>([]);
  const [today, setToday] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    if (!client || !adult) return;
    let active = true;
    void (async () => {
      const found = await client.from('child_profiles').select('nickname').eq('id', childId).maybeSingle();
      if (!active) return;
      if (found.error || !found.data) return setNickname(null);
      const [g, o, d] = await Promise.all([
        client.from('functional_goals').select('id, metric, moment, target, status, version').eq('child_id', childId).order('created_at'),
        client.from('functional_observations').select('id, goal_id, observed_on, value, context').eq('child_id', childId).order('observed_on'),
        client.rpc('family_today', { p_child: childId }),
      ]);
      if (!active) return;
      setFailed(Boolean(g.error || o.error || d.error || !d.data));
      setGoals((g.data as Goal[] | null) ?? []);
      setObservations((o.data as Observation[] | null) ?? []);
      setToday((d.data as string | null) ?? null);
      setNickname((found.data as { nickname: string }).nickname);
    })();
    return () => {
      active = false;
    };
  }, [client, adult, childId, refresh]);

  if (!client) return <Unavailable />;
  if (loading) return null;
  if (!adult || !session) return <Navigate to="/signin" replace state={{ from: `/account/child/${childId}/progress` }} />;
  if (nickname === undefined) return null;
  if (nickname === null) return <Navigate to="/account" replace />;

  const reload = (next: Notice = null) => {
    setNotice(next);
    setRefresh((n) => n + 1);
  };
  const order = { active: 0, paused: 1, ended: 2 };
  const sorted = [...goals].sort((a, b) => order[a.status] - order[b.status]);
  const activeCount = goals.filter((g) => g.status === 'active').length;

  return (
    <Page>
      <PageTitle>{t('progress.title', { name: nickname })}</PageTitle>
      <p className="text-lg">{t('progress.intro')}</p>
      {failed && <Message kind="error">{t('progress.couldNotLoad')}</Message>}
      {notice && <Message kind={notice.kind}>{notice.text}</Message>}
      {!failed && today && (
        <>
          {sorted.length === 0 && <p className="rounded-xl bg-white p-4 text-lg">{t('progress.noGoals')}</p>}
          {sorted.map((goal) => (
            <GoalCard
              key={goal.id}
              childId={childId}
              goal={goal}
              observations={observations.filter((o) => o.goal_id === goal.id)}
              today={today}
              canResume={activeCount < maxActiveGoals}
              onChange={reload}
            />
          ))}
          {activeCount < maxActiveGoals ? <NewGoal childId={childId} onSaved={reload} /> : <p>{t('progress.twoGoals')}</p>}
        </>
      )}
      <p>{t('progress.notAScore')}</p>
      <Link to={`/account/child/${childId}`} className={textLink}>
        {t('plan.backToChild', { name: nickname })}
      </Link>
    </Page>
  );
}

function GoalCard({
  childId,
  goal,
  observations,
  today,
  canResume,
  onChange,
}: {
  childId: string;
  goal: Goal;
  observations: Observation[];
  today: string;
  canResume: boolean;
  onChange: (notice?: Notice) => void;
}) {
  const { t, i18n } = useTranslation();
  const { client } = useAuth();
  const lang = i18n.language === 'ml' ? 'ml' : 'en';
  const headingId = useId();
  const [busy, setBusy] = useState(false);
  const report = goalReport(goal.metric, observations, today);

  const setStatus = async (status: Goal['status']) => {
    if (!client) return;
    setBusy(true);
    const { error } = await client.rpc('save_goal', {
      p_goal: goal.id,
      p_child: childId,
      p_metric: goal.metric,
      p_moment: goal.moment,
      p_target: goal.target,
      p_status: status,
      p_version: goal.version,
    });
    setBusy(false);
    if (!error) return onChange();
    onChange({ kind: 'error', text: t(error.code === 'P0007' ? 'parentRoutines.changedElsewhere' : error.code === 'P0001' ? 'progress.twoGoals' : 'auth.tryLater') });
  };

  const remove = async (id: string) => {
    if (!client) return;
    const { error } = await client.rpc('delete_observation', { p_id: id });
    onChange(error ? { kind: 'error', text: t('auth.tryLater') } : { kind: 'info', text: t('progress.deleted') });
  };

  const missing = (count: number) => t('progress.notEnough', { count, needed: periodSize });

  return (
    <article aria-labelledby={headingId} className="flex flex-col gap-3 rounded-xl bg-white p-4">
      <h2 id={headingId} className="text-xl font-bold">
        {t(`progress.metrics.${goal.metric}`)} · {t(`routines.names.${goal.moment}`)}
      </h2>
      {goal.status !== 'active' && <p className="font-semibold">{t(`progress.status.${goal.status}`)}</p>}
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-lg">
        <dt className="font-semibold">{t('progress.baseline')}</dt>
        <dd>{report.baseline ? formatSummary(t, goal.metric, report.baseline) : missing(report.baselineCount)}</dd>
        <dt className="font-semibold">{t('progress.current')}</dt>
        <dd>
          {report.current
            ? formatSummary(t, goal.metric, report.current)
            : report.baseline
              ? missing(report.currentCount)
              : t('progress.afterBaseline')}
        </dd>
        {goal.target !== null && (
          <>
            <dt className="font-semibold">{t('progress.target')}</dt>
            <dd>{formatValue(t, goal.metric, goal.target)}</dd>
          </>
        )}
      </dl>
      <p>{t('progress.recordedDays', { count: report.recordedDays, days: windowDays })}</p>

      {goal.status === 'active' && <ObservationForm goal={goal} today={today} onSaved={onChange} />}

      {observations.length > 0 && (
        <details>
          <summary className="cursor-pointer font-semibold">{t('progress.recent')}</summary>
          <ul className="mt-2 flex flex-col gap-2">
            {[...observations]
              .reverse()
              .slice(0, 7)
              .map((o) => (
                <li key={o.id} className="flex flex-wrap items-center gap-2">
                  <span className="flex-1">
                    {dayLabel(o.observed_on, lang)}: {formatValue(t, goal.metric, o.value)}
                    {o.context && o.context !== 'usual' && <> · {t(`progress.contexts.${o.context}`)}</>}
                  </span>
                  <button
                    type="button"
                    className={secondary}
                    aria-label={t('progress.deleteDay', { day: dayLabel(o.observed_on, lang) })}
                    onClick={() => void remove(o.id)}
                  >
                    {t('parentRoutines.delete')}
                  </button>
                </li>
              ))}
          </ul>
        </details>
      )}

      <div className="flex flex-wrap gap-2">
        {goal.status === 'active' && (
          <button type="button" disabled={busy} className={secondary} onClick={() => void setStatus('paused')}>
            {t('progress.pause')}
          </button>
        )}
        {goal.status !== 'active' && canResume && (
          <button type="button" disabled={busy} className={secondary} onClick={() => void setStatus('active')}>
            {t('progress.resume')}
          </button>
        )}
        {goal.status !== 'ended' && (
          <button type="button" disabled={busy} className={secondary} onClick={() => void setStatus('ended')}>
            {t('progress.end')}
          </button>
        )}
      </div>
    </article>
  );
}

// Recording takes well under a minute: a day, one value and, if it helps, what kind of day it was.
function ObservationForm({ goal, today, onSaved }: { goal: Goal; today: string; onSaved: (notice?: Notice) => void }) {
  const { t, i18n } = useTranslation();
  const { client } = useAuth();
  const lang = i18n.language === 'ml' ? 'ml' : 'en';
  const info = metrics[goal.metric];
  const ids = { day: useId(), value: useId(), context: useId(), choice: useId() };
  const [day, setDay] = useState(today);
  const [value, setValue] = useState('');
  const [context, setContext] = useState<ObservationContext | ''>('');
  const [problem, setProblem] = useState<'range' | 'taken' | 'failed' | null>(null);
  const [busy, setBusy] = useState(false);

  const save = async (replace: boolean) => {
    if (!client) return;
    const number = Number(value);
    if (value.trim() === '' || !Number.isInteger(number) || number < info.min || number > info.max) return setProblem('range');
    setBusy(true);
    const { error } = await client.rpc('record_observation', {
      p_id: crypto.randomUUID(),
      p_goal: goal.id,
      p_date: day,
      p_value: number,
      p_context: context || null,
      p_replace: replace,
    });
    setBusy(false);
    if (error) return setProblem(error.code === '23505' ? 'taken' : 'failed');
    setProblem(null);
    setValue('');
    onSaved({ kind: 'info', text: t('progress.saved') });
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void save(false);
  };

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-3 rounded-xl bg-accent p-3">
      <h3 className="text-lg font-bold">{t('progress.record')}</h3>
      <label htmlFor={ids.day} className="font-semibold">
        {t('progress.day')}
      </label>
      <select id={ids.day} value={day} onChange={(e) => setDay(e.target.value)} className="min-h-12 rounded-xl border-2 border-primary bg-white px-3">
        {Array.from({ length: windowDays }, (_, i) => daysBefore(today, i)).map((d, i) => (
          <option key={d} value={d}>
            {i === 0 ? t('progress.today') : i === 1 ? t('progress.yesterday') : dayLabel(d, lang)}
          </option>
        ))}
      </select>

      {info.input === 'number' ? (
        <>
          <label htmlFor={ids.value} className="font-semibold">
            {t(`progress.question.${goal.metric}`)}
          </label>
          <input
            id={ids.value}
            type="number"
            inputMode="numeric"
            min={info.min}
            max={info.max}
            step={1}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            aria-describedby={problem === 'range' ? `${ids.value}-problem` : undefined}
            className="min-h-12 rounded-xl border-2 border-primary bg-white px-3 text-lg"
          />
        </>
      ) : (
        <fieldset>
          <legend className="mb-2 font-semibold">{t(`progress.question.${goal.metric}`)}</legend>
          <div className="flex flex-wrap gap-2">
            {(info.input === 'yesNo' ? [1, 0] : [1, 2, 3]).map((v) => (
              <label key={v} className="flex min-h-12 items-center gap-2 rounded-xl border-2 border-primary bg-white px-4">
                <input type="radio" name={ids.choice} checked={value === String(v)} onChange={() => setValue(String(v))} />
                {formatValue(t, goal.metric, v)}
              </label>
            ))}
          </div>
        </fieldset>
      )}

      <label htmlFor={ids.context} className="font-semibold">
        {t('progress.contextLabel')}
      </label>
      <select
        id={ids.context}
        value={context}
        onChange={(e) => setContext(e.target.value as ObservationContext | '')}
        className="min-h-12 rounded-xl border-2 border-primary bg-white px-3"
      >
        <option value="">{t('progress.contextNone')}</option>
        {observationContexts.map((c) => (
          <option key={c} value={c}>
            {t(`progress.contexts.${c}`)}
          </option>
        ))}
      </select>

      {problem === 'range' && (
        <Message kind="error">
          <span id={`${ids.value}-problem`}>{t('progress.outOfRange', { min: info.min, max: info.max })}</span>
        </Message>
      )}
      {problem === 'failed' && <Message kind="error">{t('auth.tryLater')}</Message>}
      {problem === 'taken' ? (
        <div className="flex flex-col gap-2">
          <Message kind="error">{t('progress.alreadyRecorded')}</Message>
          <button type="button" disabled={busy} className={primary} onClick={() => void save(true)}>
            {t('progress.replace')}
          </button>
        </div>
      ) : (
        <button type="submit" disabled={busy} className={primary}>
          {t('progress.save')}
        </button>
      )}
    </form>
  );
}

function NewGoal({ childId, onSaved }: { childId: string; onSaved: (notice?: Notice) => void }) {
  const { t } = useTranslation();
  const { client } = useAuth();
  const ids = { metric: useId(), moment: useId(), target: useId() };
  const [metric, setMetric] = useState<MetricCode | ''>('');
  const [moment, setMoment] = useState<GoalMoment>('homework');
  const [target, setTarget] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!client) return;
    if (!metric) return setProblem(t('progress.chooseMeasure'));
    const info = metrics[metric];
    const number = target.trim() === '' ? null : Number(target);
    if (number !== null && (!Number.isInteger(number) || number < info.min || number > info.max)) {
      return setProblem(t('progress.outOfRange', { min: info.min, max: info.max }));
    }
    setBusy(true);
    const { error } = await client.rpc('save_goal', {
      p_goal: null,
      p_child: childId,
      p_metric: metric,
      p_moment: moment,
      p_target: number,
      p_status: 'active',
      p_version: null,
    });
    setBusy(false);
    if (error) return setProblem(t(error.code === 'P0001' ? 'progress.twoGoals' : 'auth.tryLater'));
    setProblem(null);
    setMetric('');
    setTarget('');
    onSaved({ kind: 'info', text: t('progress.goalSaved') });
  };

  return (
    <form onSubmit={(e) => void submit(e)} noValidate className="flex flex-col gap-3 rounded-xl bg-white p-4">
      <h2 className="text-xl font-bold">{t('progress.newGoal')}</h2>
      <p>{t('progress.newGoalHelp')}</p>
      <fieldset className="flex flex-col gap-2">
        <legend id={ids.metric} className="mb-1 font-semibold">
          {t('progress.measure')}
        </legend>
        {metricCodes.map((m) => (
          <label key={m} className="flex min-h-12 items-center gap-3 rounded-xl border-2 border-primary px-4">
            <input
              type="radio"
              name={ids.metric}
              checked={metric === m}
              onChange={() => {
                setMetric(m);
                setMoment(metrics[m].moment);
              }}
            />
            {t(`progress.metrics.${m}`)}
          </label>
        ))}
      </fieldset>
      <label htmlFor={ids.moment} className="font-semibold">
        {t('progress.moment')}
      </label>
      <select id={ids.moment} value={moment} onChange={(e) => setMoment(e.target.value as GoalMoment)} className="min-h-12 rounded-xl border-2 border-primary bg-white px-3">
        {goalMoments.map((m) => (
          <option key={m} value={m}>
            {t(`routines.names.${m}`)}
          </option>
        ))}
      </select>
      {metric && metrics[metric].input === 'number' && (
        <>
          <label htmlFor={ids.target} className="font-semibold">
            {t('progress.targetLabel')}
          </label>
          <input
            id={ids.target}
            type="number"
            inputMode="numeric"
            min={metrics[metric].min}
            max={metrics[metric].max}
            value={target}
            onChange={(e) => setTarget(e.target.value)}
            className="min-h-12 rounded-xl border-2 border-primary bg-white px-3 text-lg"
          />
        </>
      )}
      {problem && <Message kind="error">{problem}</Message>}
      <button type="submit" disabled={busy} className={primary}>
        {t('progress.addGoal')}
      </button>
    </form>
  );
}
