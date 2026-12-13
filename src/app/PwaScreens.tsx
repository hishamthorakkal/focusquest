import { useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { BigButton } from '../components/ui';
import { useSync } from '../features/sync/SyncProvider';
import { sinceLabel } from '../features/sync/SyncStatus';
import { install, isIos, updateNow, usePwa } from './pwa';

// Offered, never forced. In child mode only on the home screen, so an activity is never interrupted.
export function UpdateBanner() {
  const { t } = useTranslation();
  const { updateReady } = usePwa();
  const { pathname } = useLocation();
  if (!updateReady || (pathname.startsWith('/child/') && pathname !== '/child/')) return null;
  return (
    <div role="status" className="flex flex-wrap items-center justify-center gap-3 bg-accent px-4 py-3 text-lg print:hidden">
      <span>{t('pwa.updateReady')}</span>
      <button type="button" onClick={updateNow} className="min-h-12 rounded-xl border-2 border-primary bg-white px-4 font-bold">
        {t('pwa.updateNow')}
      </button>
    </div>
  );
}

// Settings: installing the app, and on a child's device, what is waiting to upload (plan 15.3, risk
// register: storage may be cleared after a while without use unless the app is installed).
export function DeviceSection() {
  const { t, i18n } = useTranslation();
  const { canInstall, installed } = usePwa();
  const sync = useSync();
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-2xl font-bold">{t('pwa.title')}</h2>
      {installed ? (
        <p className="text-lg">{t('pwa.installed')}</p>
      ) : canInstall ? (
        <>
          <p className="text-lg">{t('pwa.installWhy')}</p>
          <BigButton onClick={() => void install()}>{t('pwa.install')}</BigButton>
        </>
      ) : (
        <p className="text-lg">
          {t('pwa.installWhy')} {isIos() ? t('pwa.installIos') : t('pwa.installMenu')}
        </p>
      )}
      {sync.active && (
        <>
          <p className="text-lg">{sync.persisted ? t('pwa.storageKept') : t('pwa.storageMayClear')}</p>
          <p role="status" className="text-lg">
            {sync.pending > 0
              ? t('sync.waiting', { count: sync.pending, since: sinceLabel(sync.oldestPending!, i18n.language) })
              : sync.online
                ? t('sync.allUploaded')
                : t('sync.offline')}
          </p>
          {sync.pending > 0 && (
            <BigButton variant="secondary" onClick={() => void sync.flushNow()}>
              {t('sync.tryNow')}
            </BigButton>
          )}
        </>
      )}
    </section>
  );
}
