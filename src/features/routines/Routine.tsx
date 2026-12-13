import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { demoRoutineSteps } from '../../demo/fixtures';
import { Page, PageTitle } from '../../components/ui';

// A visual checklist. Steps can be ticked in any order and unticked; nothing is lost for leaving steps undone.
export function Routine() {
  const { t } = useTranslation();
  const [done, setDone] = useState<ReadonlySet<string>>(new Set());
  const toggle = (id: string) =>
    setDone((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <Page>
      <PageTitle>{t('routines.title')}</PageTitle>
      <ul className="flex flex-col gap-3">
        {demoRoutineSteps.map((id) => (
          <li key={id}>
            <label className="flex min-h-16 cursor-pointer items-center gap-4 rounded-2xl border-2 border-primary bg-white px-5 py-4 text-xl font-semibold">
              <input
                type="checkbox"
                checked={done.has(id)}
                onChange={() => toggle(id)}
                className="size-8 accent-[var(--fq-primary)]"
              />
              {t(`routines.steps.${id}`)}
            </label>
          </li>
        ))}
      </ul>
      <p role="status" className="text-xl font-bold">
        {done.size === demoRoutineSteps.length ? t('routines.allDone') : ''}
      </p>
    </Page>
  );
}
