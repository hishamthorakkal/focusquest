import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { feelingOptions, helpOptions, type FeelingCode, type HelpChoice } from './codes';
import { BigButton, BigLink, Page, PageTitle } from '../../components/ui';
import { useAuth } from '../auth/AuthProvider';

// Every feeling is accepted the same way; choosing help is optional (plan section 5, emotional wellbeing).
// On a linked child device the check-in is sent as coded values, never free text. In the demo it stays
// in memory. The child never sees an upload problem: a check-in that fails to send is simply not
// stored (the offline outbox that retries it arrives in week 11).
export function Feelings() {
  const { t } = useTranslation();
  const { client, device } = useAuth();
  const [feeling, setFeeling] = useState<FeelingCode | null>(null);
  const [helpChosen, setHelpChosen] = useState(false);

  const choose = (help: HelpChoice) => {
    setHelpChosen(true);
    if (client && device && feeling) {
      void client
        .rpc('record_feeling', {
          p_id: crypto.randomUUID(),
          p_feeling: feeling,
          p_help: help,
          p_client_time: new Date().toISOString(),
        })
        .then(
          () => undefined,
          () => undefined,
        );
    }
  };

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
          <BigButton key={id} onClick={() => choose(id)} variant="secondary">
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
