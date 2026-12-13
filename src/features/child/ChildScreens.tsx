import { Link, Outlet } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useSettings } from '../../app/settings';
import { themes } from '../../themes';
import { demoChild } from '../../demo/fixtures';
import { BigLink, Page, PageTitle } from '../../components/ui';

// Consistent navigation on every child screen: Home on the left, Finish for today on the right.
export function ChildLayout() {
  const { t } = useTranslation();
  return (
    <>
      <nav aria-label={t('app.name')} className="flex items-center justify-between gap-3 bg-primary px-4 py-3">
        <Link to="/child" className="rounded-xl bg-white px-4 py-3 text-lg font-bold text-ink">
          <span aria-hidden="true">🏠 </span>
          {t('nav.home')}
        </Link>
        <Link to="/child/done" className="rounded-xl bg-white px-4 py-3 text-lg font-bold text-ink">
          {t('nav.finish')}
        </Link>
      </nav>
      <Outlet />
    </>
  );
}

export function GuideIcon() {
  const { settings } = useSettings();
  return (
    <span aria-hidden="true" className="text-6xl">
      {themes[settings.theme].guideIcon}
    </span>
  );
}

export function ChildHome() {
  const { t } = useTranslation();
  return (
    <Page>
      <div className="flex items-center gap-4">
        <GuideIcon />
        <PageTitle>{t('child.greeting', { name: demoChild.nickname })}</PageTitle>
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
