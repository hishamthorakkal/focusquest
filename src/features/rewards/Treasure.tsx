import { useTranslation } from 'react-i18next';
import { useSettings } from '../../app/settings';
import { avatarCatalogue, type MenuItem, type RewardRequest } from '../../engine/rewards';
import { Page, PageTitle } from '../../components/ui';
import { GuideIcon, useServerCoins } from '../child/ChildScreens';
import { useRewards } from './RewardsProvider';

const smallButton = 'min-h-14 rounded-xl px-4 py-2 text-lg font-bold';
const primary = `${smallButton} bg-primary text-primary-ink`;
const secondary = `${smallButton} border-2 border-primary bg-white text-ink`;
const card = 'flex flex-wrap items-center justify-between gap-3 rounded-2xl border-2 border-primary bg-white px-4 py-3';

export function useRewardLabel() {
  const { t } = useTranslation();
  return (item: Pick<MenuItem | RewardRequest, 'labelKey' | 'label'>) => (item.labelKey ? t(item.labelKey) : (item.label ?? ''));
}

// Nothing here is timed, random or for sale with money, and nothing can be lost (plan 13.1).
export function Treasure() {
  const { t } = useTranslation();
  const { settings } = useSettings();
  const { state, coins, buy, wear, request } = useRewards();
  const label = useRewardLabel();
  const guide = t(`themes.${settings.theme}.guide`);
  const pending = state.requests.filter((r) => r.status === 'pending');
  const server = useServerCoins();

  // A linked device shows the coins stored for the child. Spending them is not on the server yet.
  if (server) {
    return (
      <Page>
        <PageTitle>{t('rewards.title')}</PageTitle>
        <div className="flex items-center gap-5 rounded-2xl bg-accent px-5 py-4">
          <GuideIcon />
          <p className="text-3xl font-bold">
            <span aria-hidden="true">🪙 </span>
            {t('rewards.coins', { count: server.coins })}
          </p>
        </div>
        <p className="text-xl">{t('rewards.spendingSoon')}</p>
      </Page>
    );
  }

  return (
    <Page>
      <PageTitle>{t('rewards.title')}</PageTitle>
      <div className="flex items-center gap-5 rounded-2xl bg-accent px-5 py-4">
        <GuideIcon />
        <p className="text-3xl font-bold">
          <span aria-hidden="true">🪙 </span>
          {t('rewards.coins', { count: coins })}
        </p>
      </div>

      <section className="flex flex-col gap-3">
        <h2 className="text-2xl font-bold">{t('rewards.achievementsTitle')}</h2>
        {state.achievements.length === 0 ? (
          <p className="text-lg">{t('rewards.noAchievements')}</p>
        ) : (
          <ul className="flex flex-wrap gap-2">
            {state.achievements.map((id) => (
              <li key={id} className="rounded-full bg-white px-4 py-2 text-lg font-semibold">
                <span aria-hidden="true">🏅 </span>
                {t(`rewards.achievements.${id}`)}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="text-2xl font-bold">{t('rewards.homeRewardsTitle')}</h2>
        <p className="text-lg">{t('rewards.homeRewardsHelp')}</p>
        {pending.length > 0 && (
          <ul className="flex flex-col gap-2">
            {pending.map((r) => (
              <li key={r.id} className="rounded-xl bg-accent px-4 py-3 text-lg font-semibold">
                <span aria-hidden="true">⏳ </span>
                {t('rewards.asked', { name: label(r) })} · {t('rewards.waiting')}
              </li>
            ))}
          </ul>
        )}
        <ul className="flex flex-col gap-3">
          {state.menu.map((item) => (
            <li key={item.id} className={card}>
              <span className="text-lg font-semibold">
                {label(item)} · <span className="whitespace-nowrap">🪙 {item.cost}</span>
              </span>
              {coins >= item.cost ? (
                <button type="button" className={primary} onClick={() => request(item.id)}>
                  {t('rewards.ask')}
                </button>
              ) : (
                <span className="text-base">{t('rewards.needMore', { count: item.cost - coins })}</span>
              )}
            </li>
          ))}
        </ul>
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="text-2xl font-bold">{t('rewards.itemsTitle', { guide })}</h2>
        <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {avatarCatalogue.map((item) => {
            const name = t(`rewards.items.${item.id}`);
            const owned = state.owned.includes(item.id);
            const wearing = state.equipped === item.id;
            return (
              <li key={item.id} className={card}>
                <span className="text-lg font-semibold">
                  <span aria-hidden="true" className="text-3xl">
                    {item.icon}{' '}
                  </span>
                  {name}
                </span>
                {wearing ? (
                  <button type="button" className={secondary} onClick={() => wear(null)} aria-label={`${t('rewards.takeOff')}: ${name}`}>
                    {t('rewards.takeOff')}
                  </button>
                ) : owned ? (
                  <button type="button" className={primary} onClick={() => wear(item.id)} aria-label={`${t('rewards.wear')}: ${name}`}>
                    {t('rewards.wear')}
                  </button>
                ) : coins >= item.cost ? (
                  <button type="button" className={primary} onClick={() => buy(item.id)} aria-label={`${t('rewards.buy', { count: item.cost })}: ${name}`}>
                    {t('rewards.buy', { count: item.cost })}
                  </button>
                ) : (
                  <span className="text-base">{t('rewards.needMore', { count: item.cost - coins })}</span>
                )}
              </li>
            );
          })}
        </ul>
      </section>
    </Page>
  );
}
