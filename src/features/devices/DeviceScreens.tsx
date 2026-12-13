import { useEffect, useState, type FormEvent } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { BigButton, BigLink, Page, PageTitle } from '../../components/ui';
import { useAuth } from '../auth/AuthProvider';
import { Field, Message, SubmitButton, Unavailable } from '../auth/AuthScreens';
import { useLinkedChild } from './useLinkedChild';

interface DeviceRow {
  id: string;
  label: string | null;
  linked_by: string;
  linked_at: string | null;
  expires_at: string | null;
  revoked_at: string | null;
  last_seen_at: string | null;
}

// How long ago a device last reached the server. A device away for days may hold changes it has not
// uploaded yet (plan 15.3 step 2).
function lastSeenLabel(iso: string | null, t: TFunction, now = Date.now()) {
  if (!iso) return t('devices.neverSeen');
  const hours = (now - new Date(iso).getTime()) / 3_600_000;
  if (hours < 1) return t('devices.seenRecently');
  if (hours < 24) return t('devices.seenHours', { count: Math.floor(hours) });
  return t('devices.seenDays', { count: Math.floor(hours / 24) });
}

const smallButton = 'min-h-12 rounded-xl border-2 border-primary bg-white px-4 font-semibold';

// Shown in groups of four so it is easy to read aloud and type: ABCD-EFGH.
export const formatCode = (code: string) => `${code.slice(0, 4)}-${code.slice(4)}`;

// On a child's page: the devices linked to this child, and a way to link another.
export function ChildDevices({ childId, isOwner, myId }: { childId: string; isOwner: boolean; myId: string }) {
  const { t, i18n } = useTranslation();
  const { client } = useAuth();
  const navigate = useNavigate();
  const [devices, setDevices] = useState<DeviceRow[]>([]);
  const [refresh, setRefresh] = useState(0);
  const [label, setLabel] = useState('');
  const [code, setCode] = useState('');
  const [problem, setProblem] = useState<'' | 'limit' | 'policy' | 'failed'>('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!client) return;
    let active = true;
    void client
      .from('child_device_sessions')
      .select('id, label, linked_by, linked_at, expires_at, revoked_at, last_seen_at')
      .eq('child_id', childId)
      .order('created_at')
      .then(({ data, error }) => {
        if (!active) return;
        if (error) return setProblem('failed');
        const now = new Date();
        // Only devices that can still open child mode; waiting codes are shown when created.
        setDevices(
          (data as DeviceRow[]).filter((d) => d.linked_at && !d.revoked_at && d.expires_at && new Date(d.expires_at) > now),
        );
      });
    return () => {
      active = false;
    };
  }, [client, childId, refresh]);

  const createCode = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    const { data, error } = await client!.rpc('create_device_link', { p_child: childId, p_label: label.trim() || null });
    setBusy(false);
    if (error) {
      const known: Record<string, typeof problem> = { P0001: 'limit', P0003: 'policy' };
      return setProblem(known[error.code] ?? 'failed');
    }
    setProblem('');
    setLabel('');
    setCode(data as string);
  };

  const revoke = async (id: string) => {
    const { error } = await client!.rpc('revoke_child_device', { p_session: id });
    if (error) setProblem('failed');
    else setRefresh((n) => n + 1);
  };

  // Shared device: end the adult session first (plan 15.1 step 6), then link this browser.
  const switchToThisDevice = async () => {
    await client!.auth.signOut();
    navigate('/link-device', { state: { code } });
  };

  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-2xl font-bold">{t('devices.title')}</h2>
      {devices.length === 0 ? (
        <p className="text-lg">{t('devices.none')}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {devices.map((d) => {
            const name = d.label ?? t('devices.unnamed');
            return (
              <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-white px-4 py-3">
                <span className="text-lg">
                  <span className="font-semibold">{name}</span> ·{' '}
                  {t('devices.linkedOn', { date: new Date(d.linked_at!).toLocaleDateString(i18n.language) })} ·{' '}
                  {lastSeenLabel(d.last_seen_at, t)}
                </span>
                {(isOwner || d.linked_by === myId) && (
                  <button type="button" className={smallButton} onClick={() => void revoke(d.id)} aria-label={t('devices.revokeNamed', { name })}>
                    {t('devices.revoke')}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}

      <form onSubmit={createCode} className="flex flex-col gap-4 rounded-xl bg-white p-4" noValidate>
        <h3 className="text-xl font-bold">{t('devices.linkTitle')}</h3>
        <Field
          label={t('devices.label')}
          value={label}
          onChange={setLabel}
          autoComplete="off"
          help={t('devices.labelHelp')}
          required={false}
        />
        {problem === 'limit' && <Message kind="error">{t('devices.limit')}</Message>}
        {problem === 'policy' && <Message kind="error">{t('family.policyChanged')}</Message>}
        {problem === 'failed' && <Message kind="error">{t('auth.tryLater')}</Message>}
        <SubmitButton busy={busy}>{t('devices.createCode')}</SubmitButton>
        {code && (
          <div className="flex flex-col gap-3 rounded-xl bg-accent p-4">
            <p role="status" className="font-semibold">
              {t('devices.codeReady')}
            </p>
            <p className="text-center font-mono text-4xl font-bold tracking-widest" aria-label={t('devices.codeLabel', { code: code.split('').join(' ') })}>
              {formatCode(code)}
            </p>
            <p className="text-lg">{t('devices.otherDevice')}</p>
            <BigButton variant="secondary" onClick={() => void switchToThisDevice()}>
              {t('devices.useThisDevice')}
            </BigButton>
          </div>
        )}
      </form>
    </section>
  );
}

// On the child's device: type the parent's code to link this browser to one child.
export function LinkDevice() {
  const { t } = useTranslation();
  const { client, session, adult, loading } = useAuth();
  const linked = useLinkedChild();
  const navigate = useNavigate();
  const given = (useLocation().state as { code?: unknown } | null)?.code;
  const [code, setCode] = useState(typeof given === 'string' ? formatCode(given) : '');
  const [problem, setProblem] = useState<'' | 'invalid' | 'tooMany' | 'failed'>('');
  const [busy, setBusy] = useState(false);

  if (!client) return <Unavailable />;
  if (loading || linked.state === 'loading') return null;
  if (linked.state === 'linked') return <Navigate to="/child" replace />;

  if (adult) {
    return (
      <Page>
        <PageTitle>{t('devices.setUpTitle')}</PageTitle>
        <p className="text-lg">{t('devices.adultSignedIn')}</p>
        <BigButton onClick={() => void client.auth.signOut()}>{t('devices.signOutAndContinue')}</BigButton>
      </Page>
    );
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    // The device's own identity: an anonymous user with no email (plan 15.1 step 1).
    if (!session) {
      const { error } = await client.auth.signInAnonymously();
      if (error) {
        setBusy(false);
        return setProblem('failed');
      }
    }
    const { data, error } = await client.rpc('link_child_device', { p_code: code });
    setBusy(false);
    if (error) {
      if (error.code === 'P0006') return navigate('/child', { replace: true });
      return setProblem(error.code === 'P0001' ? 'tooMany' : 'failed');
    }
    if (!data) return setProblem('invalid');
    navigate('/child', { replace: true });
  };

  return (
    <Page>
      <PageTitle>{t('devices.setUpTitle')}</PageTitle>
      <p className="text-lg">{t('devices.setUpIntro')}</p>
      <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
        <Field label={t('devices.codeField')} value={code} onChange={setCode} autoComplete="off" />
        {problem === 'invalid' && <Message kind="error">{t('devices.codeInvalid')}</Message>}
        {problem === 'tooMany' && <Message kind="error">{t('devices.tooMany')}</Message>}
        {problem === 'failed' && <Message kind="error">{t('auth.tryLater')}</Message>}
        <SubmitButton busy={busy}>{t('devices.linkThisDevice')}</SubmitButton>
      </form>
    </Page>
  );
}

// Child mode on a device whose link was revoked, expired or removed.
export function DeviceUnlinked() {
  const { t } = useTranslation();
  return (
    <Page>
      <PageTitle>{t('devices.unlinkedTitle')}</PageTitle>
      <p className="text-xl">{t('devices.unlinkedBody')}</p>
      <BigLink to="/link-device">{t('devices.setUpTitle')}</BigLink>
      <BigLink to="/" variant="secondary">
        {t('nav.start')}
      </BigLink>
    </Page>
  );
}
