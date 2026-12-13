import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSettings } from '../../app/settings';
import { demoMissionSteps } from '../../demo/fixtures';
import { BigButton, BigLink, Page, PageTitle } from '../../components/ui';
import { GuideIcon } from '../child/ChildScreens';
import { CoinsEarned } from '../rewards/CoinsEarned';
import { todayKey } from '../rewards/RewardsProvider';

// One instruction at a time. Skipping and breaks are always available and never cost anything (plan section 3).
export function Mission() {
  const { t } = useTranslation();
  const { settings } = useSettings();
  const [step, setStep] = useState(0);
  const [onBreak, setOnBreak] = useState(false);
  const total = demoMissionSteps.length;
  const guide = t(`themes.${settings.theme}.guide`);

  if (onBreak) {
    return (
      <Page>
        <PageTitle>{t('mission.breakTitle')}</PageTitle>
        <p className="text-xl">{t('mission.breakBody')}</p>
        <BigButton onClick={() => setOnBreak(false)}>{t('mission.ready')}</BigButton>
      </Page>
    );
  }

  if (step >= total) {
    return (
      <Page>
        <GuideIcon />
        <PageTitle>{t('mission.finishedTitle')}</PageTitle>
        <p className="text-xl">{t('mission.finishedBody')}</p>
        <CoinsEarned event={{ kind: 'missionFinished', key: `mission:demo:${todayKey()}` }} />
        <BigLink to="/child">{t('nav.home')}</BigLink>
      </Page>
    );
  }

  const next = () => setStep((s) => s + 1);
  return (
    <Page>
      <p className="text-lg font-semibold">{t('mission.stepOf', { current: step + 1, total })}</p>
      <GuideIcon />
      <PageTitle key={step}>{t(`mission.steps.${demoMissionSteps[step]}`, { guide })}</PageTitle>
      <BigButton onClick={next}>{t('mission.done')}</BigButton>
      <BigButton onClick={next} variant="secondary">
        {t('mission.skip')}
      </BigButton>
      <BigButton onClick={() => setOnBreak(true)} variant="secondary">
        {t('mission.break')}
      </BigButton>
    </Page>
  );
}
