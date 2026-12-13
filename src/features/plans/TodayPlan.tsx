import { useEffect, useState } from 'react';
import { Link, Navigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Page, PageTitle } from '../../components/ui';
import { useAuth } from '../auth/AuthProvider';
import { Message, Unavailable, textLink } from '../auth/AuthScreens';
import type { ContentBody, ContentKind } from '../../content/schema';

interface Published {
  id: string;
  intervention_id: string;
  kind: ContentKind;
  content: ContentBody;
}

interface Planned {
  assignment: string;
  version: string;
  kind: ContentKind;
  content: ContentBody;
  completed: boolean;
  confirmed: boolean;
}

const maxActivities = 6;

// A guardian chooses today's activities from reviewed, published content (plan sections 11 and 15.3).
// The day is the family's, worked out by the server in the owner's time zone.
export function TodayPlan() {
  const { t, i18n } = useTranslation();
  const { childId = '' } = useParams();
  const { client, session, adult, loading } = useAuth();
  const lang = i18n.language === 'ml' ? 'ml' : 'en';
  const [nickname, setNickname] = useState<string | null | undefined>(undefined);
  const [available, setAvailable] = useState<Published[]>([]);
  const [planned, setPlanned] = useState<Planned[]>([]);
  const [chosen, setChosen] = useState<string[]>([]);
  const [notice, setNotice] = useState<{ kind: 'error' | 'info'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    if (!client || !adult) return;
    let active = true;
    void (async () => {
      const found = await client.from('child_profiles').select('nickname').eq('id', childId).maybeSingle();
      if (!active) return;
      if (found.error || !found.data) return setNickname(null);
      const [content, today] = await Promise.all([
        client.from('intervention_versions').select('id, intervention_id, kind, content').eq('is_published', true).order('intervention_id'),
        client.rpc('todays_plan', { p_child: childId }),
      ]);
      if (!active) return;
      const current = (today.data as Planned[] | null) ?? [];
      const offered = ((content.data as Published[] | null) ?? []).filter((c) => c.kind === 'mission' || c.kind === 'demonstration' || c.kind === 'offline');
      setAvailable(offered);
      setPlanned(current);
      // Something unpublished since it was planned stays in today's plan, but cannot be chosen again.
      setChosen(current.map((p) => p.version).filter((v) => offered.some((o) => o.id === v)));
      setNickname((found.data as { nickname: string }).nickname);
    })();
    return () => {
      active = false;
    };
  }, [client, adult, childId, refresh]);

  if (!client) return <Unavailable />;
  if (loading) return null;
  if (!adult || !session) return <Navigate to="/signin" replace state={{ from: `/account/child/${childId}/plan` }} />;
  if (nickname === undefined) return null;
  if (nickname === null) return <Navigate to="/account" replace />;

  const toggle = (id: string) =>
    setChosen((list) => (list.includes(id) ? list.filter((v) => v !== id) : list.length < maxActivities ? [...list, id] : list));

  const save = async () => {
    setBusy(true);
    const { error } = await client.rpc('assign_daily_plan', { p_child: childId, p_versions: chosen });
    setBusy(false);
    const problem = error?.code === 'P0001' ? 'plan.tooManyChanges' : error?.code === '55000' ? 'plan.paused' : 'auth.tryLater';
    setNotice(error ? { kind: 'error', text: t(problem) } : { kind: 'info', text: t('plan.saved') });
    setRefresh((n) => n + 1);
  };

  const confirm = async (item: Planned) => {
    setBusy(true);
    const { error } = await client.rpc('confirm_offline_practice', { p_assignment: item.assignment });
    setBusy(false);
    setNotice(error ? { kind: 'error', text: t('auth.tryLater') } : { kind: 'info', text: t('plan.confirmed', { count: item.content.coins ?? 0 }) });
    setRefresh((n) => n + 1);
  };
  const offlineToday = planned.filter((p) => p.kind === 'offline');

  const unchanged = chosen.length === planned.length && chosen.every((v, i) => v === planned[i]?.version);

  return (
    <Page>
      <PageTitle>{t('plan.title', { name: nickname })}</PageTitle>
      <p className="text-lg">{t('plan.intro', { max: maxActivities })}</p>
      {available.length === 0 ? (
        <p className="rounded-xl bg-white p-4 text-lg">{t('plan.noneAvailable')}</p>
      ) : (
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-2 text-xl font-bold">{t('plan.choose')}</legend>
          {available.map((item) => {
            const done = planned.find((p) => p.version === item.id)?.completed;
            return (
              <label key={item.id} className="flex min-h-14 items-center gap-3 rounded-xl border-2 border-primary bg-white px-4 py-3 text-lg">
                <input
                  type="checkbox"
                  checked={chosen.includes(item.id)}
                  onChange={() => toggle(item.id)}
                  disabled={!chosen.includes(item.id) && chosen.length >= maxActivities}
                  className="h-5 w-5"
                />
                <span className="font-semibold">{item.content.title[lang]}</span>
                <span>· {t(`review.kinds.${item.kind}`)}</span>
                {done && <span>· {t('plan.doneToday')}</span>}
              </label>
            );
          })}
        </fieldset>
      )}
      {offlineToday.length > 0 && (
        <section className="flex flex-col gap-2">
          <h2 className="text-xl font-bold">{t('plan.offlineTitle')}</h2>
          <p>{t('plan.offlineIntro')}</p>
          {offlineToday.map((item) => (
            <div key={item.assignment} className="flex flex-wrap items-center gap-3 rounded-xl bg-white p-4">
              <span className="flex-1 text-lg">
                <span className="font-semibold">{item.content.title[lang]}</span>
                {item.completed && !item.confirmed && <> · {t('plan.childSaysDone')}</>}
              </span>
              {item.confirmed ? (
                <span className="font-semibold">{t('plan.coinsAdded')}</span>
              ) : (
                <button type="button" disabled={busy} onClick={() => void confirm(item)} className="min-h-12 rounded-xl bg-primary px-4 font-semibold text-primary-ink">
                  {t('plan.confirm', { count: item.content.coins ?? 0 })}
                </button>
              )}
            </div>
          ))}
        </section>
      )}
      {chosen.length > 0 && (
        <p>{t('plan.order', { list: chosen.map((id) => available.find((a) => a.id === id)?.content.title[lang] ?? '').join(' → ') })}</p>
      )}
      {notice && <Message kind={notice.kind}>{notice.text}</Message>}
      {available.length > 0 && (
        <button
          type="button"
          onClick={() => void save()}
          disabled={busy || chosen.length === 0 || unchanged}
          className="flex min-h-16 w-full items-center justify-center rounded-2xl bg-primary px-6 py-4 text-xl font-bold text-primary-ink disabled:opacity-60"
        >
          {t('plan.save')}
        </button>
      )}
      <Link to={`/account/child/${childId}`} className={textLink}>
        {t('plan.backToChild', { name: nickname })}
      </Link>
    </Page>
  );
}
