import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { demoProgress, type MetricUnit } from '../../demo/fixtures';
import { BigLink, Page, PageTitle } from '../../components/ui';
import { ParentRewards } from '../rewards/ParentRewards';

// The real parent area sits behind adult sign-in (plan 15.1). This demo shows only made-up figures.
export function ParentDemo() {
  const { t } = useTranslation();
  const format = (value: number | null, unit: MetricUnit) =>
    value === null ? t('parent.missing') : t(`parent.${unit}`, { count: value });

  return (
    <Page>
      <PageTitle>{t('parent.title')}</PageTitle>
      <p role="note" className="rounded-xl bg-accent px-4 py-3 font-semibold">
        {t('parent.note')}
      </p>
      <h2 className="text-2xl font-bold">{t('parent.goal')}</h2>
      <table className="w-full border-collapse overflow-hidden rounded-xl bg-white text-left">
        <thead>
          <tr className="bg-primary text-primary-ink">
            <th scope="col" className="p-3">
              <span className="sr-only">{t('parent.goal')}</span>
            </th>
            <th scope="col" className="p-3">
              {t('parent.baseline')}
            </th>
            <th scope="col" className="p-3">
              {t('parent.current')}
            </th>
          </tr>
        </thead>
        <tbody>
          {demoProgress.map(({ metric, unit, baseline, current }) => (
            <tr key={metric} className="border-t border-gray-200">
              <th scope="row" className="p-3 font-semibold">
                {t(`parent.metrics.${metric}`)}
              </th>
              <td className="p-3">{format(baseline, unit)}</td>
              <td className="p-3">{format(current, unit)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <ParentRewards />
      <section className="flex flex-col gap-3">
        <h2 className="text-2xl font-bold">{t('card.demoTitle')}</h2>
        <p>{t('card.demoBody')}</p>
        <BigLink to="/parent/card/morning" variant="secondary">
          <span aria-hidden="true">🖨️</span>
          {t('card.demoLink')}
        </BigLink>
      </section>
      <section className="rounded-xl bg-white p-4">
        <h2 className="text-xl font-bold">{t('parent.coaching')}</h2>
        <p>{t('parent.coachingBody')}</p>
        <Link to="/parent/academy" className="font-semibold underline">
          {t('academy.demoLink')}
        </Link>
      </section>
    </Page>
  );
}
