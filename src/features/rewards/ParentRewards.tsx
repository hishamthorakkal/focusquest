import { useId, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { coinValues, menuCostLimits, parentAwardReasons } from '../../engine/rewards';
import { demoChild } from '../../demo/fixtures';
import { useRewards } from './RewardsProvider';
import { useRewardLabel } from './Treasure';

const button = 'min-h-12 rounded-xl px-4 py-2 font-bold';
const primary = `${button} bg-primary text-primary-ink`;
const secondary = `${button} border-2 border-primary bg-white text-ink`;

// Adult-only actions. In the real app these require adult sign-in and are refused to child sessions (plan 15.8).
export function ParentRewards() {
  const { t } = useTranslation();
  const { state, coins, awardFromParent, resolve, addMenuItem, removeMenuItem } = useRewards();
  const label = useRewardLabel();
  const [awardMessage, setAwardMessage] = useState('');
  const [name, setName] = useState('');
  const [cost, setCost] = useState('');
  const [addError, setAddError] = useState(false);
  const nameId = useId();
  const costId = useId();
  const errorId = useId();
  const pending = state.requests.filter((r) => r.status === 'pending');
  const resolved = state.requests.filter((r) => r.status !== 'pending');
  const child = demoChild.nickname;

  const onAdd = (e: FormEvent) => {
    e.preventDefault();
    const ok = addMenuItem(name, Number(cost));
    setAddError(!ok);
    if (ok) {
      setName('');
      setCost('');
    }
  };

  return (
    <section className="flex flex-col gap-4 rounded-xl bg-white p-4">
      <h2 className="text-2xl font-bold">{t('rewards.parentTitle')}</h2>
      <p className="text-lg font-semibold">{t('rewards.parentBalance', { name: child, count: coins })}</p>

      <div className="flex flex-col gap-2">
        <h3 className="text-xl font-bold">{t('rewards.awardTitle')}</h3>
        <p>{t('rewards.awardHelp', { count: coinValues.parentAward })}</p>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {parentAwardReasons.map((reason) => (
            <button
              key={reason}
              type="button"
              className={secondary}
              onClick={() => {
                awardFromParent(reason);
                setAwardMessage(t('rewards.awarded', { count: coinValues.parentAward }));
              }}
            >
              {t(`rewards.awards.${reason}`)}
            </button>
          ))}
        </div>
        <p role="status" className="font-semibold">
          {awardMessage}
        </p>
      </div>

      <div className="flex flex-col gap-2">
        <h3 className="text-xl font-bold">{t('rewards.requestsTitle')}</h3>
        {pending.length === 0 ? (
          <p>{t('rewards.noRequests')}</p>
        ) : (
          <>
            <p>{t('rewards.declineHelp', { name: child })}</p>
            <ul className="flex flex-col gap-2">
              {pending.map((r) => (
                <li key={r.id} className="flex flex-wrap items-center gap-2 rounded-xl bg-surface p-3">
                  <span className="flex-1 font-semibold">
                    {label(r)} · 🪙 {r.cost}
                  </span>
                  <button type="button" className={primary} onClick={() => resolve(r.id, 'given')} aria-label={`${t('rewards.markGiven')}: ${label(r)}`}>
                    {t('rewards.markGiven')}
                  </button>
                  <button type="button" className={secondary} onClick={() => resolve(r.id, 'declined')} aria-label={`${t('rewards.decline')}: ${label(r)}`}>
                    {t('rewards.decline')}
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
        {resolved.length > 0 && (
          <ul className="flex flex-col gap-1">
            {resolved.map((r) => (
              <li key={r.id}>
                {label(r)}: {t(r.status === 'given' ? 'rewards.statusGiven' : 'rewards.statusDeclined')}
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="flex flex-col gap-2">
        <h3 className="text-xl font-bold">{t('rewards.menuTitle')}</h3>
        <ul className="flex flex-col gap-2">
          {state.menu.map((item) => (
            <li key={item.id} className="flex items-center gap-2 rounded-xl bg-surface p-3">
              <span className="flex-1">
                {label(item)} · 🪙 {item.cost}
              </span>
              <button type="button" className={secondary} onClick={() => removeMenuItem(item.id)} aria-label={t('rewards.remove', { name: label(item) })}>
                ✕
              </button>
            </li>
          ))}
        </ul>
        <form onSubmit={onAdd} className="flex flex-col gap-2" noValidate>
          <h4 className="font-bold">{t('rewards.addTitle')}</h4>
          <label htmlFor={nameId}>{t('rewards.addName')}</label>
          <input
            id={nameId}
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={60}
            autoComplete="off"
            aria-describedby={addError ? errorId : undefined}
            className="min-h-12 rounded-xl border-2 border-primary px-3"
          />
          <label htmlFor={costId}>{t('rewards.addCost')}</label>
          <input
            id={costId}
            type="number"
            inputMode="numeric"
            min={menuCostLimits.min}
            max={menuCostLimits.max}
            value={cost}
            onChange={(e) => setCost(e.target.value)}
            aria-describedby={addError ? errorId : undefined}
            className="min-h-12 w-32 rounded-xl border-2 border-primary px-3"
          />
          {addError && (
            <p id={errorId} role="alert" className="font-semibold text-red-800">
              {t('rewards.addError')}
            </p>
          )}
          <button type="submit" className={primary}>
            {t('rewards.add')}
          </button>
        </form>
      </div>
    </section>
  );
}
