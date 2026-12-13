import { useTranslation } from 'react-i18next';
import { useSync } from './SyncProvider';

// "When" in a few words: the time today, otherwise the day and time.
export function sinceLabel(iso: string, language: string, now = new Date()) {
  const at = new Date(iso);
  const sameDay = at.toDateString() === now.toDateString();
  return at.toLocaleString(language, sameDay ? { hour: 'numeric', minute: '2-digit' } : { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
}

// Plan 15.3 step 8. Quiet while everything is uploaded; otherwise one calm line for whoever holds the
// device, never a warning aimed at the child.
export function SyncStatus() {
  const { t, i18n } = useTranslation();
  const { active, pending, oldestPending, online } = useSync();
  if (!active || (pending === 0 && online)) return null;
  return (
    <p role="status" className="bg-white px-4 py-2 text-center text-lg">
      <span aria-hidden="true">{pending > 0 ? '⏳ ' : '📴 '}</span>
      {pending > 0
        ? t('sync.waiting', { count: pending, since: sinceLabel(oldestPending!, i18n.language) })
        : t('sync.offline')}
    </p>
  );
}
