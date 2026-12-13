import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { earnedFor, type EarnEvent } from '../../engine/rewards';
import { useRewards } from './RewardsProvider';

// Credits an event once and says what it earned. If the event was already credited before this screen
// appeared (for example a second adventure on the same day), it says so instead of implying new coins.
export function CoinsEarned({ event }: { event: EarnEvent }) {
  const { t } = useTranslation();
  const { state, earn } = useRewards();
  const [alreadyEarned] = useState(() => earnedFor(state, event.key).length > 0);

  useEffect(() => {
    earn(event);
    // The event's key makes repeats harmless, including the double effect run in development.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [event.key]);

  const entries = earnedFor(state, event.key);
  const coins = entries.reduce((sum, e) => sum + e.amount, 0);
  const achievements = entries.filter((e) => e.reason === 'achievement').map((e) => e.key.replace('achievement:', ''));

  return (
    <div role="status" className="flex flex-col gap-2 rounded-2xl bg-accent px-5 py-4 text-xl font-bold">
      {alreadyEarned ? (
        <p>{t('rewards.alreadyEarned')}</p>
      ) : coins > 0 ? (
        <>
          <p>
            <span aria-hidden="true">🪙 </span>
            {t('rewards.earnedNow', { count: coins })}
          </p>
          {achievements.map((id) => (
            <p key={id}>
              <span aria-hidden="true">🏅 </span>
              {t('rewards.newAchievement', { name: t(`rewards.achievements.${id}`) })}
            </p>
          ))}
        </>
      ) : null}
    </div>
  );
}
