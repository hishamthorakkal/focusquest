import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { useSettings } from '../../app/settings';
import { languages, type Language } from '../../i18n';
import { themes, type ThemeId } from '../../themes';
import { BigButton, BigLink, Page, PageTitle } from '../../components/ui';
import { useAuth } from '../auth/AuthProvider';
import { PRIVACY_NOTICE_VERSION } from '../auth/policy';
import { DeviceSection } from '../../app/PwaScreens';

export function Landing() {
  const { t } = useTranslation();
  const { client, adult, device } = useAuth();
  return (
    <Page>
      <PageTitle>{t('app.name')}</PageTitle>
      <p className="text-2xl font-semibold">{t('app.tagline')}</p>
      {/* With a backend, accounts and linked devices save to it; only the demos stay in this browser. */}
      <p className="text-lg">{client ? t('landing.introConnected') : t('landing.intro')}</p>
      <BigLink to="/child">{device ? t('devices.startChildMode') : t('landing.child')}</BigLink>
      <BigLink to="/parent" variant="secondary">
        {t('landing.parent')}
      </BigLink>
      {client && (
        <BigLink to={adult ? '/account' : '/signin'} variant="secondary">
          {adult ? t('auth.accountTitle') : t('auth.parentSignIn')}
        </BigLink>
      )}
      {client && !device && (
        <BigLink to="/link-device" variant="secondary">
          {t('devices.setUpTitle')}
        </BigLink>
      )}
    </Page>
  );
}

export function SettingsScreen() {
  const { t } = useTranslation();
  const { settings, update } = useSettings();
  const { device } = useAuth();
  const motionId = useId();
  const textId = useId();
  return (
    <Page>
      <PageTitle>{t('settings.title')}</PageTitle>

      <fieldset className="flex flex-col gap-3">
        <legend className="mb-2 text-2xl font-bold">{t('settings.language')}</legend>
        {(Object.keys(languages) as Language[]).map((id) => (
          <BigButton
            key={id}
            onClick={() => update({ language: id })}
            variant={settings.language === id ? 'primary' : 'secondary'}
            pressed={settings.language === id}
          >
            <span lang={id}>{languages[id]}</span>
          </BigButton>
        ))}
      </fieldset>

      {device ? (
        // On a child's device the world comes from the child's profile, chosen with a grown-up.
        <p className="text-lg">{t('settings.themeFromProfile')}</p>
      ) : (
      <fieldset className="flex flex-col gap-3">
        <legend className="mb-2 text-2xl font-bold">{t('settings.theme')}</legend>
        {(Object.keys(themes) as ThemeId[]).map((id) => (
          <BigButton
            key={id}
            onClick={() => update({ theme: id })}
            variant={settings.theme === id ? 'primary' : 'secondary'}
            pressed={settings.theme === id}
          >
            <span aria-hidden="true">{themes[id].guideIcon}</span>
            {t(`themes.${id}.name`)}
          </BigButton>
        ))}
      </fieldset>
      )}

      <div className="flex items-center gap-4 rounded-2xl border-2 border-primary bg-white px-5 py-4">
        <input
          id={motionId}
          type="checkbox"
          checked={settings.reduceMotion}
          onChange={(e) => update({ reduceMotion: e.target.checked })}
          aria-describedby={`${motionId}-help`}
          className="size-8 accent-[var(--fq-primary)]"
        />
        <div>
          <label htmlFor={motionId} className="text-xl font-bold">
            {t('settings.motion')}
          </label>
          <p id={`${motionId}-help`}>{t('settings.motionHelp')}</p>
        </div>
      </div>

      <div className="flex items-center gap-4 rounded-2xl border-2 border-primary bg-white px-5 py-4">
        <input
          id={textId}
          type="checkbox"
          checked={settings.largeText}
          onChange={(e) => update({ largeText: e.target.checked })}
          aria-describedby={`${textId}-help`}
          className="size-8 accent-[var(--fq-primary)]"
        />
        <div>
          <label htmlFor={textId} className="text-xl font-bold">
            {t('settings.largeText')}
          </label>
          <p id={`${textId}-help`}>{t('settings.largeTextHelp')}</p>
        </div>
      </div>

      <DeviceSection />
    </Page>
  );
}

const privacyRecords = ['support', 'routines', 'feelings', 'activities', 'goals', 'pauses', 'devices', 'lessons'] as const;

export function Privacy() {
  const { t } = useTranslation();
  return (
    <Page>
      <PageTitle>{t('privacy.title')}</PageTitle>
      <p className="text-lg">{t('privacy.body1')}</p>
      <p className="text-lg">{t('privacy.body2')}</p>
      <p className="text-lg">{t('privacy.body3')}</p>
      <h2 className="text-2xl font-bold">{t('privacy.accountsTitle')}</h2>
      <p className="text-lg">{t('privacy.accounts1')}</p>
      <p className="text-lg">{t('privacy.childProfile')}</p>
      <h2 className="text-2xl font-bold">{t('privacy.recordsTitle')}</h2>
      <ul className="flex list-disc flex-col gap-1 ps-6 text-lg">
        {privacyRecords.map((key) => (
          <li key={key}>{t(`privacy.records.${key}`)}</li>
        ))}
      </ul>
      <p className="text-lg">{t('privacy.noFreeText')}</p>
      <h2 className="text-2xl font-bold">{t('privacy.whoTitle')}</h2>
      <p className="text-lg">{t('privacy.accounts2')}</p>
      <p className="text-lg">{t('privacy.whoDevice')}</p>
      <p className="text-lg">{t('privacy.whoOperators')}</p>
      <h2 className="text-2xl font-bold">{t('privacy.whereTitle')}</h2>
      <p className="text-lg">{t('privacy.whereServer')}</p>
      <p className="text-lg">{t('privacy.whereDevice')}</p>
      <h2 className="text-2xl font-bold">{t('privacy.deleteTitle')}</h2>
      <p className="text-lg">{t('privacy.accounts3')}</p>
      <p>{t('privacy.version', { version: PRIVACY_NOTICE_VERSION })}</p>
    </Page>
  );
}

export function NotFound() {
  const { t } = useTranslation();
  return (
    <Page>
      <PageTitle>{t('notFound.title')}</PageTitle>
      <BigLink to="/">{t('nav.start')}</BigLink>
    </Page>
  );
}
