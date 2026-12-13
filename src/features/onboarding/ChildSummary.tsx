import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../auth/AuthProvider';
import { textLink } from '../auth/AuthScreens';
import { supportGroups, type SupportProfile } from './codes';
import { feelingOptions } from '../feelings/codes';

interface CheckIn {
  id: string;
  feeling_code: string;
  help_choice: string | null;
  server_time: string;
}

// On a child's page: what the parent shared during onboarding, and the child's recent feelings
// check-ins. Check-ins are a plain list, never a score or a chart of "good" and "bad" days.
export function ChildSummary({ childId, nickname, isOwner }: { childId: string; nickname: string; isOwner: boolean }) {
  const { t, i18n } = useTranslation();
  const { client } = useAuth();
  const [profile, setProfile] = useState<SupportProfile | null>(null);
  const [checkIns, setCheckIns] = useState<CheckIn[]>([]);

  useEffect(() => {
    if (!client) return;
    let active = true;
    void (async () => {
      const since = new Date(Date.now() - 14 * 86_400_000).toISOString();
      const [about, feelings] = await Promise.all([
        client.from('child_support_profiles').select('interests, strengths, difficulties, supports').eq('child_id', childId).maybeSingle(),
        client
          .from('feeling_checkins')
          .select('id, feeling_code, help_choice, server_time')
          .eq('child_id', childId)
          .gte('server_time', since)
          .order('server_time', { ascending: false }),
      ]);
      if (!active) return;
      setProfile((about.data as SupportProfile | null) ?? null);
      setCheckIns((feelings.data as CheckIn[] | null) ?? []);
    })();
    return () => {
      active = false;
    };
  }, [client, childId]);

  const icon = (code: string) => feelingOptions.find((f) => f.id === code)?.icon ?? '';
  const shared = profile && supportGroups.some((g) => profile[g].length > 0);

  return (
    <>
      <section className="flex flex-col gap-3">
        <h2 className="text-2xl font-bold">{t('onboarding.aboutTitle', { name: nickname })}</h2>
        {shared ? (
          <dl className="flex flex-col gap-2 rounded-xl bg-white p-4">
            {supportGroups
              .filter((g) => profile[g].length > 0)
              .map((g) => (
                <div key={g}>
                  <dt className="font-bold">{t(`onboarding.groups.${g}`)}</dt>
                  <dd>{profile[g].map((code) => t(`onboarding.options.${g}.${code}`)).join(', ')}</dd>
                </div>
              ))}
          </dl>
        ) : (
          <p className="text-lg">{t('onboarding.nothingShared')}</p>
        )}
        {isOwner && (
          <Link to={`/account/child/${childId}/setup`} className={`${textLink} self-start`}>
            {t('onboarding.edit')}
          </Link>
        )}
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="text-2xl font-bold">{t('feelingsLog.title')}</h2>
        {checkIns.length === 0 ? (
          <p className="text-lg">{t('feelingsLog.none')}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {checkIns.map((c) => (
              <li key={c.id} className="rounded-xl bg-white px-4 py-3 text-lg">
                <span aria-hidden="true">{icon(c.feeling_code)} </span>
                <span className="font-semibold">{t(`feelings.options.${c.feeling_code}`)}</span>
                {c.help_choice && c.help_choice !== 'nothing' && <> · {t(`feelings.help.${c.help_choice}`)}</>}
                {' · '}
                {new Date(c.server_time).toLocaleString(i18n.language, { dateStyle: 'medium', timeStyle: 'short' })}
              </li>
            ))}
          </ul>
        )}
        <p>{t('feelingsLog.note')}</p>
      </section>
    </>
  );
}
