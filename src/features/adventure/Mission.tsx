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
}

type Outcome = { duplicate: boolean; completed: boolean; coins: number } | 'unsent' | null;

// Today's plan from the server, chosen by the child's adults from reviewed content. Activity is recorded
// as it happens; if the network fails the child still finishes normally (the outbox arrives in week 11).
function TodaysAdventure() {
  const { t, i18n } = useTranslation();
  const { client } = useAuth();
  const server = useServerCoins();
  const lang = i18n.language === 'ml' ? 'ml' : 'en';
  const [plan, setPlan] = useState<PlanItem[] | 'error' | undefined>(undefined);
  const [chosen, setChosen] = useState<PlanItem | null>(null);
  const [outcome, setOutcome] = useState<Outcome>(null);

  useEffect(() => {
    if (!client) return;
    let active = true;
    void client.rpc('todays_plan').then(({ data, error }) => {
      if (active) setPlan(error ? 'error' : ((data as PlanItem[] | null) ?? []));
    });
    return () => {
      active = false;
    };
  }, [client]);

  const send = async (item: PlanItem, type: 'started' | 'paused' | 'completed') => {
    if (!client) return null;
    try {
      const { data, error } = await client.rpc('record_activity', {
        p_event: crypto.randomUUID(),
        p_assignment: item.assignment,
        p_type: type,
        p_client_time: new Date().toISOString(),
      });
      return error ? null : (data as { duplicate: boolean; completed: boolean; coins: number });
    } catch {
      return null;
    }
  };

  if (plan === undefined) return null;

  if (chosen) {
    const finish = async () => {
      const result = await send(chosen, 'completed');
      setOutcome(result ?? 'unsent');
      if (result) server?.refresh();
      if (plan !== 'error') setPlan(plan.map((p) => (p.assignment === chosen.assignment ? { ...p, completed: true } : p)));
    };
    return (
      <StepRunner
        key={chosen.assignment}
        steps={chosen.content.steps.map((s) => s[lang])}
        onBreak={() => void send(chosen, 'paused')}
        onFinish={() => void finish()}
        finished={
          <div role="status" className="rounded-2xl bg-accent px-5 py-4 text-xl font-bold">
            {outcome && outcome !== 'unsent' && !outcome.duplicate && outcome.coins > 0 && (
              <p>
                <span aria-hidden="true">🪙 </span>
                {t('rewards.earnedNow', { count: outcome.coins })}
              </p>
            )}
            {outcome && outcome !== 'unsent' && outcome.duplicate && <p>{t('rewards.alreadyEarned')}</p>}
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
