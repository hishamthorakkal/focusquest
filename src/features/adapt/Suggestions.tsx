import { useEffect, useId, useState, type FormEvent } from 'react';
import { Link, Navigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Page, PageTitle } from '../../components/ui';
import { useAuth } from '../auth/AuthProvider';
import { Message, Unavailable, textLink } from '../auth/AuthScreens';
import type { MetricCode } from '../progress/metrics';
import { goalReport } from '../progress/report';
import { dayLabel } from '../progress/Progress';
import { suggestions, type Signals, type Suggestion } from './rules';

export const pauseReasons = ['distress', 'conflict', 'tired', 'unwell', 'other'] as const;
export const pauseLengths = [1, 2, 3, 7, 14] as const;

interface GoalRow {
  id: string;
  metric: MetricCode;
  status: string;
}

interface ObservationRow {
  goal_id: string;
  observed_on: string;
  value: number;
}

const button = 'min-h-12 rounded-xl px-4 font-semibold';

// Suggestions from the adaptation and safety rules (plan sections 9 and 14), a pause for new
// activities, and where to get help. Adults only.
export function Suggestions() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language === 'ml' ? 'ml' : 'en';
  const { childId = '' } = useParams();
  const { client, session, adult, loading } = useAuth();
  const [nickname, setNickname] = useState<string | null | undefined>(undefined);
  const [signals, setSignals] = useState<Signals | null>(null);
  const [list, setList] = useState<Suggestion[]>([]);
  const [failed, setFailed] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'error' | 'info'; text: string } | null>(null);
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    if (!client || !adult) return;
    let active = true;
    void (async () => {
      const found = await client.from('child_profiles').select('nickname').eq('id', childId).maybeSingle();
      if (!active) return;
      if (found.error || !found.data) return setNickname(null);
      const [s, g, o] = await Promise.all([
        client.rpc('adaptation_signals', { p_child: childId }),
        client.from('functional_goals').select('id, metric, status').eq('child_id', childId),
        client.from('functional_observations').select('goal_id, observed_on, value').eq('child_id', childId),
      ]);
      if (!active) return;
      const sig = s.data as Signals | null;
      setFailed(Boolean(s.error || g.error || o.error || !sig));
      if (sig) {
        const observations = (o.data as ObservationRow[] | null) ?? [];
        const goals = ((g.data as GoalRow[] | null) ?? [])
          .filter((goal) => goal.status === 'active')
          .map((goal) => {
            const mine = observations.filter((ob) => ob.goal_id === goal.id);
            return { id: goal.id, metric: goal.metric, report: goalReport(goal.metric, mine, sig.today), observations: mine.length };
          });
        setList(suggestions(sig, goals));
      }
      setSignals(sig);
      setNickname((found.data as { nickname: string }).nickname);
    })();
    return () => {
      active = false;
    };
  }, [client, adult, childId, refresh]);

  if (!client) return <Unavailable />;
  if (loading) return null;
  if (!adult || !session) return <Navigate to="/signin" replace state={{ from: `/account/child/${childId}/support` }} />;
  if (nickname === undefined) return null;
  if (nickname === null) return <Navigate to="/account" replace />;

  const resume = async () => {
    const { error } = await client.rpc('resume_activities', { p_child: childId });
    setNotice(error ? { kind: 'error', text: t('auth.tryLater') } : { kind: 'info', text: t('support.resumed') });
    setRefresh((n) => n + 1);
  };

  return (
    <Page>
      <PageTitle>{t('support.title', { name: nickname })}</PageTitle>
      <p className="text-lg">{t('support.intro')}</p>
      {failed && <Message kind="error">{t('support.couldNotLoad')}</Message>}
      {notice && <Message kind={notice.kind}>{notice.text}</Message>}

      {signals && !failed && (
        <>
          {signals.pausedUntil ? (
            <section className="flex flex-col gap-3 rounded-xl bg-accent p-4">
              <h2 className="text-xl font-bold">{t('support.pausedTitle')}</h2>
              <p>{t('support.pausedBody', { day: dayLabel(signals.pausedUntil, lang) })}</p>
              <button type="button" className={`${button} border-2 border-primary bg-white`} onClick={() => void resume()}>
                {t('support.resume')}
              </button>
            </section>
          ) : (
            <PauseForm
              childId={childId}
              onDone={(text, kind) => {
                setNotice({ kind, text });
                setRefresh((n) => n + 1);
              }}
            />
          )}

          <section className="flex flex-col gap-3">
            <h2 className="text-2xl font-bold">{t('support.suggestionsTitle')}</h2>
            {list.length === 0 ? (
              <p className="rounded-xl bg-white p-4">{t('support.none')}</p>
            ) : (
              <ul className="flex flex-col gap-3">
                {list.map((s) => (
                  <li key={`${s.rule}:${s.metric ?? ''}`} className={`flex flex-col gap-1 rounded-xl p-4 ${s.safety ? 'border-2 border-red-800 bg-red-50' : 'bg-white'}`}>
                    {s.safety && <p className="font-bold text-red-800">{t('support.safety')}</p>}
                    <h3 className="text-lg font-bold">{t(`support.codes.${s.code}.title`)}</h3>
                    {s.metric && <p className="font-semibold">{t('support.forGoal', { goal: t(`progress.metrics.${s.metric}`) })}</p>}
                    <p>{t(`support.codes.${s.code}.body`)}</p>
                    <p className="text-sm">{t('support.rule', { id: s.rule })}</p>
                  </li>
                ))}
              </ul>
            )}
            <p>{t('support.placeholder')}</p>
          </section>
        </>
      )}

      <GettingHelp />
      <Link to={`/account/child/${childId}`} className={textLink}>
        {t('plan.backToChild', { name: nickname })}
      </Link>
    </Page>
  );
}

function PauseForm({ childId, onDone }: { childId: string; onDone: (text: string, kind: 'error' | 'info') => void }) {
  const { t } = useTranslation();
  const { client } = useAuth();
  const ids = { reason: useId(), days: useId() };
  const [reason, setReason] = useState<(typeof pauseReasons)[number]>('distress');
  const [days, setDays] = useState<number>(2);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!client) return;
    setBusy(true);
    const { error } = await client.rpc('pause_activities', { p_child: childId, p_days: days, p_reason: reason });
    setBusy(false);
    onDone(error ? t('auth.tryLater') : t('support.paused'), error ? 'error' : 'info');
  };

  return (
    <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-3 rounded-xl bg-white p-4">
      <h2 className="text-xl font-bold">{t('support.pauseTitle')}</h2>
      <p>{t('support.pauseHelp')}</p>
      <label htmlFor={ids.reason} className="font-semibold">
        {t('support.reason')}
      </label>
      <select id={ids.reason} value={reason} onChange={(e) => setReason(e.target.value as (typeof pauseReasons)[number])} className="min-h-12 rounded-xl border-2 border-primary bg-white px-3">
        {pauseReasons.map((r) => (
          <option key={r} value={r}>
            {t(`support.reasons.${r}`)}
          </option>
        ))}
      </select>
      <label htmlFor={ids.days} className="font-semibold">
        {t('support.howLong')}
      </label>
      <select id={ids.days} value={days} onChange={(e) => setDays(Number(e.target.value))} className="min-h-12 rounded-xl border-2 border-primary bg-white px-3">
        {pauseLengths.map((d) => (
          <option key={d} value={d}>
            {t('support.days', { count: d })}
          </option>
        ))}
      </select>
      <button type="submit" disabled={busy} className={`${button} bg-primary text-primary-ink disabled:opacity-60`}>
        {t('support.pause')}
      </button>
    </form>
  );
}

// Plan section 14. Always shown, whatever the rules say. Contact details need the safety reviewer's
// check before real families use the app.
export function GettingHelp() {
  const { t } = useTranslation();
  const id = useId();
  return (
    <section aria-labelledby={id} className="flex flex-col gap-2 rounded-xl border-2 border-primary bg-white p-4">
      <h2 id={id} className="text-xl font-bold">
        {t('support.helpTitle')}
      </h2>
      <ul className="flex list-disc flex-col gap-2 ps-6">
        <li className="font-semibold">{t('support.helpUrgent')}</li>
        <li>{t('support.helpPersistent')}</li>
        <li>{t('support.helpAggression')}</li>
        <li>{t('support.helpMedication')}</li>
      </ul>
    </section>
  );
}
