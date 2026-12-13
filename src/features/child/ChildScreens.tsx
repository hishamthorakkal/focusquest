import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { Link, Outlet, useOutletContext } from 'react-router-dom';
import { useLinkedChild, type LinkedChild } from '../devices/useLinkedChild';
import { DeviceUnlinked } from '../devices/DeviceScreens';
import { useTranslation } from 'react-i18next';
import { useSettings } from '../../app/settings';
import { themes } from '../../themes';
import { demoChild } from '../../demo/fixtures';
import { BigLink, Page, PageTitle } from '../../components/ui';
import { avatarCatalogue } from '../../engine/rewards';
import { useRewards } from '../rewards/RewardsProvider';
import { useAuth } from '../auth/AuthProvider';
import { useSync } from '../sync/SyncProvider';
import { SyncStatus } from '../sync/SyncStatus';

// On a linked device the coin balance is the server's ledger (plan 15.2); the demo keeps its in-memory one.
const ServerCoinsContext = createContext<{ coins: number; refresh: () => void } | null>(null);
export const useServerCoins = () => useContext(ServerCoinsContext);

// Consistent navigation on every child screen: Home on the left, Finish for today on the right.
export function ChildLayout() {
  const { t } = useTranslation();
  const { coins } = useRewards();
  const { client } = useAuth();
  const { readCache, writeCache, refreshKey, forget } = useSync();
  const linked = useLinkedChild();
  // A child device, reachable or not: its coins are the server's, never the demo's.
  const isDevice = linked.state === 'linked' || linked.state === 'offline';
  const [serverCoins, setServerCoins] = useState(0);
  const [coinsVersion, setCoinsVersion] = useState(0);
  useEffect(() => {
    if (!client || !isDevice) return;
    let active = true;
    void (async () => {
      const { data, error } = await client
        .from('coin_ledger')
        .select('amount')
        .then(
          (r) => r,
          () => ({ data: null, error: {} }),
        );
      // Offline, the last balance this device saw.
      const total = error || !data ? await readCache<number>('coins') : (data as { amount: number }[]).reduce((sum, row) => sum + row.amount, 0);
      if (!error && total !== undefined) void writeCache('coins', total);
      if (active && total !== undefined) setServerCoins(total);
    })();
    return () => {
      active = false;
    };
  }, [client, isDevice, coinsVersion, refreshKey, readCache, writeCache]);
  const server = useMemo(() => (isDevice ? { coins: serverCoins, refresh: () => setCoinsVersion((n) => n + 1) } : null), [isDevice, serverCoins]);
  const shownCoins = server ? server.coins : coins;
  const { settings, update } = useSettings();
  const profileTheme = linked.state === 'linked' || linked.state === 'offline' ? linked.theme : undefined;
  // A linked device shows the world chosen in the child's profile.
  useEffect(() => {
    if (profileTheme && profileTheme !== settings.theme) update({ theme: profileTheme });
  }, [profileTheme, settings.theme, update]);
  // A device the server no longer accepts keeps nothing of the child's (plan 15.3 step 9).
  const unlinked = linked.state === 'unlinked';
  useEffect(() => {
    if (unlinked) void forget();
  }, [unlinked, forget]);
  const navLink = 'rounded-xl bg-white px-4 py-3 text-lg font-bold text-ink';
  if (linked.state === 'loading') return null;
  if (unlinked) return <DeviceUnlinked />;
  return (
    <ServerCoinsContext.Provider value={server}>
      <nav aria-label={t('app.name')} className="flex flex-wrap items-center justify-between gap-3 bg-primary px-4 py-3">
        <Link to="/child" className={navLink}>
          <span aria-hidden="true">🏠 </span>
          {t('nav.home')}
        </Link>
        {/* The treasure sits in the nav bar so the home screen keeps exactly three primary actions (plan section 3). */}
        <Link to="/child/treasure" className={navLink} aria-label={t('rewards.navLabel', { count: shownCoins })}>
          <span aria-hidden="true">🪙 {shownCoins}</span>
        </Link>
        <Link to="/child/done" className={navLink}>
          {t('nav.finish')}
        </Link>
      </nav>
      <SyncStatus />
      <Outlet context={linked} />
    </ServerCoinsContext.Provider>
  );
}

// The theme guide, wearing the avatar item the child chose.
export function GuideIcon() {
  const { settings } = useSettings();
  const { state } = useRewards();
  const item = avatarCatalogue.find((i) => i.id === state.equipped);
  return (
    <span aria-hidden="true" className="relative inline-block text-6xl">
      {themes[settings.theme].guideIcon}
      {item && <span className="absolute -top-4 -right-3 text-4xl">{item.icon}</span>}
    </span>
  );
}

export function ChildHome() {
  const { t } = useTranslation();
  const linked = useOutletContext<LinkedChild | undefined>();
  // A linked device greets its own child; offline, by the name this device saw last, or with no name.
  const name = linked?.state === 'linked' ? linked.nickname : linked?.state === 'offline' ? (linked.nickname ?? null) : demoChild.nickname;
  return (
    <Page>
      <div className="flex items-center gap-4">
        <GuideIcon />
        <PageTitle>{name === null ? t('child.greetingNoName') : t('child.greeting', { name })}</PageTitle>
      </div>
      <BigLink to="/child/adventure">
        <span aria-hidden="true">🧭</span>
        {t('child.adventure')}
      </BigLink>
      <BigLink to="/child/routines">
        <span aria-hidden="true">✅</span>
        {t('child.routines')}
      </BigLink>
      <BigLink to="/child/feelings">
        <span aria-hidden="true">💬</span>
        {t('child.feelings')}
      </BigLink>
    </Page>
  );
}

// Predictable end of the session: no countdown, no "one more", and offline ideas instead.
export function SessionEnd() {
  const { t } = useTranslation();
  return (
    <Page>
      <GuideIcon />
      <PageTitle>{t('done.title')}</PageTitle>
      <p className="text-xl">{t('done.body')}</p>
      <h2 className="text-2xl font-bold">{t('done.ideas')}</h2>
      <ul className="flex list-disc flex-col gap-2 ps-6 text-xl">
        <li>{t('done.idea1')}</li>
        <li>{t('done.idea2')}</li>
        <li>{t('done.idea3')}</li>
      </ul>
    </Page>
  );
}
