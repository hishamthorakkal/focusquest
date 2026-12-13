import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { feelingOptions, helpOptions } from '../../demo/fixtures';
import { BigButton, BigLink, Page, PageTitle } from '../../components/ui';

// Every feeling is accepted the same way; choosing help is optional (plan section 5, emotional wellbeing).
// The demo keeps the choice in memory only. The real check-in stores coded values, never free text.
export function Feelings() {
  const { t } = useTranslation();
  const [feeling, setFeeling] = useState<string | null>(null);
  const [helpChosen, setHelpChosen] = useState(false);

  if (helpChosen) {
    return (
      <Page>
        <PageTitle>{t('feelings.thanks')}</PageTitle>
        <BigLink to="/child">{t('nav.home')}</BigLink>
      </Page>
    );
  }

  if (feeling) {
    return (
      <Page>
        <PageTitle>{t('feelings.helpTitle')}</PageTitle>
        {helpOptions.map((id) => (
          <BigButton key={id} onClick={() => setHelpChosen(true)} variant="secondary">
            {t(`feelings.help.${id}`)}
          </BigButton>
        ))}
      </Page>
    );
  }

  return (
    <Page>
      <PageTitle>{t('feelings.title')}</PageTitle>
      <div className="grid grid-cols-2 gap-3">
        {feelingOptions.map(({ id, icon }) => (
          <BigButton key={id} onClick={() => setFeeling(id)} variant="secondary">
            <span aria-hidden="true" className="text-3xl">
              {icon}
            </span>
            {t(`feelings.options.${id}`)}
          </BigButton>
        ))}
      </div>
    </Page>
  );
}
