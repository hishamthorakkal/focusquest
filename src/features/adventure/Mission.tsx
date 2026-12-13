import { useEffect, useState, type ReactNode } from 'react';
import { useOutletContext } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useSettings } from '../../app/settings';
import { demoMissionSteps } from '../../demo/fixtures';
import { BigButton, BigLink, Page, PageTitle } from '../../components/ui';
import { GuideIcon, useServerCoins } from '../child/ChildScreens';
import { CoinsEarned } from '../rewards/CoinsEarned';
import { todayKey } from '../rewards/RewardsProvider';
import { useAuth } from '../auth/AuthProvider';
import { useSync } from '../sync/SyncProvider';
import type { LinkedChild } from '../devices/useLinkedChild';
import type { ContentBody } from '../../content/schema';

export function Mission() {
  const linked = useOutletContext<LinkedChild | undefined>();
  if (linked?.state === 'linked' || linked?.state === 'offline') return <TodaysAdventure />;
  return <DemoMission />;
}

// One instruction at a time. Skipping and breaks are always available and never cost anything (plan section 3).
function StepRunner({
  steps,
  finished,
  onBreak,
  onFinish,
}: {
  steps: string[];
  finished: ReactNode;
  onBreak?: () => void;
  onFinish?: () => void;
}) {
  const { t } = useTranslation();
  const [step, setStep] = useState(0);
  const [onBreakNow, setOnBreakNow] = useState(false);
  const total = steps.length;

  if (onBreakNow) {
    return (
      <Page>
        <PageTitle>{t('mission.breakTitle')}</PageTitle>
        <p className="text-xl">{t('mission.breakBody')}</p>
        <BigButton onClick={() => setOnBreakNow(false)}>{t('mission.ready')}</BigButton>
      </Page>
    );
  }

  if (step >= total) {
    return (
      <Page>
        <GuideIcon />
        <PageTitle>{t('mission.finishedTitle')}</PageTitle>
        <p className="text-xl">{t('mission.finishedBody')}</p>
        {finished}
        <BigLink to="/child">{t('nav.home')}</BigLink>
      </Page>
    );
  }

  const next = () => {
    if (step + 1 >= total) onFinish?.();
    setStep(step + 1);
  };
  return (
    <Page>
      <p className="text-lg font-semibold">{t('mission.stepOf', { current: step + 1, total })}</p>
      <GuideIcon />
      <PageTitle key={step}>{steps[step]}</PageTitle>
      <BigButton onClick={next}>{t('mission.done')}</BigButton>
      <BigButton onClick={next} variant="secondary">
        {t('mission.skip')}
      </BigButton>
      <BigButton
        onClick={() => {
          setOnBreakNow(true);
          onBreak?.();
        }}
        variant="secondary"
      >
        {t('mission.break')}
      </BigButton>
    </Page>
  );
}

function DemoMission() {
  const { t } = useTranslation();
  const { settings } = useSettings();
  const guide = t(`themes.${settings.theme}.guide`);
  return (
    <StepRunner
      steps={demoMissionSteps.map((id) => t(`mission.steps.${id}`, { guide }))}
      finished={<CoinsEarned event={{ kind: 'missionFinished', key: `mission:demo:${todayKey()}` }} />}
    />
  );
}

interface PlanItem {
  assignment: string;
  kind: string;
  content: ContentBody;
  completed: boolean;
  // Offline practice: whether an adult has confirmed it and added its coins.
  confirmed?: boolean;
}

type Outcome = { duplicate: boolean; completed: boolean; coins: number } | 'queued' | null;

// Today's plan from the server, chosen by the child's adults from reviewed content, with a copy kept on
// the device so it still opens offline. Activity is recorded as it happens; when the server cannot be
// reached it waits in the device's outbox and is uploaded later (plan 15.3).
function TodaysAdventure() {
  const { t, i18n } = useTranslation();
  const { client } = useAuth();
  const { submit, readCache, writeCache, refreshKey } = useSync();
  const server = useServerCoins();
  const lang = i18n.language === 'ml' ? 'ml' : 'en';
  const [plan, setPlan] = useState<PlanItem[] | 'error' | undefined>(undefined);
  const [chosen, setChosen] = useState<PlanItem | null>(null);
  const [outcome, setOutcome] = useState<Outcome>(null);

  useEffect(() => {
    if (!client) return;
    let active = true;
    void (async () => {
      const { data, error } = await client.rpc('todays_plan').then(
        (r) => r,
        () => ({ data: null, error: {} }),
      );
      const saved = await readCache<PlanItem[]>('plan');
      if (error) {
        if (active) setPlan(saved ?? 'error');
        return;
      }
      // Finishing is final for the day, so a completion this device saved is kept even if it has not
      // reached the server yet.
      const doneHere = new Set((saved ?? []).filter((p) => p.completed).map((p) => p.assignment));
      const items = ((data as PlanItem[] | null) ?? []).map((p) => (doneHere.has(p.assignment) ? { ...p, completed: true } : p));
      void writeCache('plan', items);
      if (active) setPlan(items);
    })();
    return () => {
      active = false;
    };
  }, [client, readCache, writeCache, refreshKey]);

  const send = async (item: PlanItem, type: 'started' | 'paused' | 'completed') =>
    submit('record_activity', {
      p_event: crypto.randomUUID(),
      p_assignment: item.assignment,
      p_type: type,
      p_client_time: new Date().toISOString(),
    });

  const markDone = (item: PlanItem) => {
    if (plan === 'error' || plan === undefined) return;
    const next = plan.map((p) => (p.assignment === item.assignment ? { ...p, completed: true } : p));
    setPlan(next);
    void writeCache('plan', next);
  };

  if (plan === undefined) return null;

  if (chosen?.kind === 'offline') {
    const current = plan !== 'error' ? (plan.find((p) => p.assignment === chosen.assignment) ?? chosen) : chosen;
    return (
      <OfflinePractice
        item={current}
        lang={lang}
        onDone={() => {
          void send(chosen, 'completed');
          markDone(chosen);
        }}
      />
    );
  }

  if (chosen) {
    const finish = async () => {
      markDone(chosen);
      const result = await send(chosen, 'completed');
      if (result.status === 'sent') {
        setOutcome(result.data as { duplicate: boolean; completed: boolean; coins: number });
        server?.refresh();
      } else if (result.status === 'queued') setOutcome('queued');
    };
    return (
      <StepRunner
        key={chosen.assignment}
        steps={chosen.content.steps.map((s) => s[lang])}
        onBreak={() => void send(chosen, 'paused')}
        onFinish={() => void finish()}
        finished={
          <div role="status" className="rounded-2xl bg-accent px-5 py-4 text-xl font-bold">
            {outcome && outcome !== 'queued' && !outcome.duplicate && outcome.coins > 0 && (
              <p>
                <span aria-hidden="true">🪙 </span>
                {t('rewards.earnedNow', { count: outcome.coins })}
              </p>
            )}
            {outcome && outcome !== 'queued' && outcome.duplicate && <p>{t('rewards.alreadyEarned')}</p>}
            {outcome === 'queued' && <p>{t('sync.savedHere')}</p>}
          </div>
        }
      />
    );
  }

  const choose = (item: PlanItem) => {
    setOutcome(null);
    setChosen(item);
    void send(item, 'started');
  };

  return (
    <Page>
      <div className="flex items-center gap-4">
        <GuideIcon />
        <PageTitle>{t('adventure.todayTitle')}</PageTitle>
      </div>
      {plan === 'error' && <p className="text-xl">{t('adventure.couldNotLoad')}</p>}
      {plan !== 'error' && plan.length === 0 && <p className="text-xl">{t('adventure.nothingToday')}</p>}
      {plan !== 'error' &&
        plan.map((item) => (
          <BigButton key={item.assignment} onClick={() => choose(item)} variant={item.completed ? 'secondary' : 'primary'}>
            {item.content.title[lang]}
            {item.completed && <span className="text-lg font-semibold">({t('adventure.doneToday')})</span>}
          </BigButton>
        ))}
      {(plan === 'error' || plan.length === 0) && (
        <BigLink to="/child/done" variant="secondary">
          {t('adventure.offlineIdeas')}
        </BigLink>
      )}
    </Page>
  );
}

// Practice away from the screen (plan sections 6 and 13.1). The child can say it is done; its coins
// arrive when a grown-up confirms it, because the app cannot see it happen.
function OfflinePractice({ item, lang, onDone }: { item: PlanItem; lang: 'en' | 'ml'; onDone: () => void }) {
  const { t } = useTranslation();
  return (
    <Page>
      <GuideIcon />
      <PageTitle>{item.content.title[lang]}</PageTitle>
      <p className="text-xl">{t('adventure.offlineIntro')}</p>
      <ol className="flex list-decimal flex-col gap-2 ps-6 text-xl">
        {item.content.steps.map((s, i) => (
          <li key={i}>{s[lang]}</li>
        ))}
      </ol>
      {item.completed ? (
        <p role="status" className="rounded-2xl bg-accent px-5 py-4 text-xl font-bold">
          {item.confirmed ? t('adventure.offlineConfirmed') : t('adventure.offlineWaiting')}
        </p>
      ) : (
        <BigButton onClick={onDone}>{t('adventure.offlineDone')}</BigButton>
      )}
      <BigLink to="/child" variant="secondary">
        {t('nav.home')}
      </BigLink>
    </Page>
  );
}
