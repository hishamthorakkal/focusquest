import { useEffect, useState, type FormEvent } from 'react';
import { Link, Navigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { BigButton, BigLink, Page, PageTitle } from '../../components/ui';
import { themes, type ThemeId } from '../../themes';
import { useAuth } from '../auth/AuthProvider';
import { Message, SubmitButton, Unavailable, textLink } from '../auth/AuthScreens';
import { emptySupportProfile, supportGroups, supportProfileOptions, type SupportGroup, type SupportProfile } from './codes';

type Step = 'world' | 'about' | 'ready';

// Parent onboarding for one child (plan section 8): choose a world together, then optionally share
// what the child enjoys, is good at and finds hard, and what already helps. Coded choices only; no
// diagnosis, no tests. Owners only: caregivers see the results on the child's page.
export function Setup() {
  const { t } = useTranslation();
  const { childId = '' } = useParams();
  const { client, session, adult, loading } = useAuth();
  const [step, setStep] = useState<Step>('world');
  const [child, setChild] = useState<{ nickname: string; theme: ThemeId } | null | undefined>(undefined);
  const [isOwner, setIsOwner] = useState(false);
  const [profile, setProfile] = useState<SupportProfile>(emptySupportProfile);
  const [problem, setProblem] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!client || !adult) return;
    let active = true;
    void (async () => {
      const found = await client.from('child_profiles').select('nickname, theme').eq('id', childId).maybeSingle();
      if (!active) return;
      if (found.error || !found.data) return setChild(null);
      const guardians = await client.rpc('child_guardians', { p_child: childId });
      const saved = await client
        .from('child_support_profiles')
        .select('interests, strengths, difficulties, supports')
        .eq('child_id', childId)
        .maybeSingle();
      if (!active) return;
      setIsOwner(((guardians.data ?? []) as { is_me: boolean; role: string }[]).some((g) => g.is_me && g.role === 'owner'));
      if (saved.data) setProfile(saved.data as SupportProfile);
      setChild(found.data as { nickname: string; theme: ThemeId });
    })();
    return () => {
      active = false;
    };
  }, [client, adult, childId]);

  if (!client) return <Unavailable />;
  if (loading) return null;
  if (!adult || !session) return <Navigate to="/signin" replace state={{ from: `/account/child/${childId}/setup` }} />;
  if (child === undefined) return null;
  if (child === null) return <Navigate to="/account" replace />;
  if (!isOwner) return <Navigate to={`/account/child/${childId}`} replace />;

  const chooseWorld = async (theme: ThemeId) => {
    setBusy(true);
    const { error } = await client.from('child_profiles').update({ theme }).eq('id', childId);
    setBusy(false);
    if (error) return setProblem(true);
    setProblem(false);
    setChild({ ...child, theme });
    setStep('about');
  };

  const saveAbout = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    const { error } = await client.rpc('save_support_profile', {
      p_child: childId,
      p_interests: profile.interests,
      p_strengths: profile.strengths,
      p_difficulties: profile.difficulties,
      p_supports: profile.supports,
    });
    setBusy(false);
    if (error) return setProblem(true);
    setProblem(false);
    setStep('ready');
  };

  const toggle = (group: SupportGroup, code: string) =>
    setProfile((p) => ({ ...p, [group]: p[group].includes(code) ? p[group].filter((c) => c !== code) : [...p[group], code] }));

  const stepNumber = { world: 1, about: 2, ready: 3 }[step];

  return (
    <Page>
      <p className="text-lg font-semibold">{t('onboarding.stepOf', { current: stepNumber, total: 3 })}</p>

      {step === 'world' && (
        <>
          <PageTitle>{t('onboarding.worldTitle', { name: child.nickname })}</PageTitle>
          <p className="text-lg">{t('onboarding.worldIntro')}</p>
          {(Object.keys(themes) as ThemeId[]).map((id) => (
            <BigButton key={id} onClick={() => void chooseWorld(id)} variant={child.theme === id ? 'primary' : 'secondary'} pressed={child.theme === id}>
              <span aria-hidden="true">{themes[id].guideIcon}</span>
              {t('onboarding.worldChoice', { world: t(`themes.${id}.name`), guide: t(`themes.${id}.guide`) })}
            </BigButton>
          ))}
          {busy && <p role="status">{t('onboarding.saving')}</p>}
        </>
      )}

      {step === 'about' && (
        <>
          <PageTitle>{t('onboarding.aboutTitle', { name: child.nickname })}</PageTitle>
          <p className="text-lg">{t('onboarding.aboutIntro')}</p>
          <form onSubmit={saveAbout} className="flex flex-col gap-6" noValidate>
            {supportGroups.map((group) => (
              <fieldset key={group} className="flex flex-col gap-2 rounded-xl bg-white p-4">
                <legend className="mb-1 text-xl font-bold">{t(`onboarding.groups.${group}`)}</legend>
                <div className="flex flex-wrap gap-2">
                  {supportProfileOptions[group].map((code) => (
                    <label key={code} className="flex min-h-12 items-center gap-2 rounded-xl border-2 border-primary px-3">
                      <input type="checkbox" checked={profile[group].includes(code)} onChange={() => toggle(group, code)} className="h-5 w-5" />
                      {t(`onboarding.options.${group}.${code}`)}
                    </label>
                  ))}
                </div>
              </fieldset>
            ))}
            {problem && <Message kind="error">{t('auth.tryLater')}</Message>}
            <SubmitButton busy={busy}>{t('onboarding.saveAndContinue')}</SubmitButton>
          </form>
          <button type="button" onClick={() => setStep('ready')} className={`${textLink} self-start`}>
            {t('onboarding.skip')}
          </button>
        </>
      )}

      {step === 'ready' && (
        <>
          <PageTitle>{t('onboarding.readyTitle', { name: child.nickname })}</PageTitle>
          <p className="text-lg">{t('onboarding.readyBody')}</p>
          <BigLink to={`/account/child/${childId}`}>{t('onboarding.toChildPage', { name: child.nickname })}</BigLink>
          <Link to="/account" className={textLink}>
            {t('family.backToAccount')}
          </Link>
        </>
      )}

      {problem && step === 'world' && <Message kind="error">{t('auth.tryLater')}</Message>}
    </Page>
  );
}
