import { useEffect, useId, useState, type FormEvent } from 'react';
import { Link, Navigate, useLocation, useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { BigButton, BigLink, Page, PageTitle } from '../../components/ui';
import { appUrl } from '../../services/supabase';
import { useAuth } from './AuthProvider';
import { ConsentCheck, Field, Message, SubmitButton, Unavailable, input, textLink } from './AuthScreens';
import { PRIVACY_NOTICE_VERSION } from './policy';
import { ChildDevices } from '../devices/DeviceScreens';
import { ChildSummary } from '../onboarding/ChildSummary';

interface Guardian {
  parent_id: string;
  role: 'owner' | 'caregiver';
  email: string | null;
  is_me: boolean;
}

interface Invitation {
  id: string;
  invitee_email: string | null;
  expires_at: string;
}

const smallButton = 'min-h-12 rounded-xl border-2 border-primary bg-white px-4 font-semibold';
const sectionTitle = 'text-2xl font-bold';

// The link the owner shares. The token sits after the #, so it is never sent to any web server.
export const inviteLink = (token: string) => `${appUrl()}#/invite/${token}`;

export function ChildDetails() {
  const { t } = useTranslation();
  const { childId = '' } = useParams();
  const { client, session, adult, loading } = useAuth();
  const navigate = useNavigate();
  // undefined while loading; null when the child does not exist or is not this adult's.
  const [child, setChild] = useState<{ nickname: string; age_band: string } | null | undefined>(undefined);
  const [guardians, setGuardians] = useState<Guardian[]>([]);
  const [invitations, setInvitations] = useState<Invitation[]>([]);
  const [loadFailed, setLoadFailed] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [consentCurrent, setConsentCurrent] = useState(true);
  const [consentFailed, setConsentFailed] = useState(false);

  useEffect(() => {
    if (!client || !adult) return;
    let active = true;
    void (async () => {
      const found = await client.from('child_profiles').select('nickname, age_band').eq('id', childId).maybeSingle();
      if (!active) return;
      if (found.error) return setLoadFailed(true);
      setChild(found.data);
      if (!found.data) return;
      // Whether this adult has agreed to the current notice for this child (readable only by them).
      const agreed = await client
        .from('consent_records')
        .select('policy_version')
        .eq('child_id', childId)
        .eq('policy_version', PRIVACY_NOTICE_VERSION)
        .then(
          (r) => r,
          () => ({ data: null, error: {} }),
        );
      if (!active) return;
      setConsentCurrent(agreed.error ? true : (agreed.data as unknown[] | null)?.length !== 0);
      const list = await client.rpc('child_guardians', { p_child: childId });
      if (!active) return;
      if (list.error) return setLoadFailed(true);
      const rows = list.data as Guardian[];
      setGuardians(rows);
      if (!rows.some((g) => g.is_me && g.role === 'owner')) return;
      const pending = await client
        .from('caregiver_invitations')
        .select('id, invitee_email, expires_at')
        .eq('child_id', childId)
        .eq('status', 'pending')
        .order('created_at');
      if (!active) return;
      if (pending.error) return setLoadFailed(true);
      // Past-due rows are erased by the server on the next invitation activity; never show them.
      setInvitations((pending.data as Invitation[]).filter((i) => new Date(i.expires_at) > new Date()));
    })();
    return () => {
      active = false;
    };
  }, [client, adult, childId, refresh]);

  if (!client) return <Unavailable />;
  if (loading) return null;
  if (!adult || !session) return <Navigate to="/signin" replace state={{ from: `/account/child/${childId}` }} />;

  const back = (
    <Link to="/account" className={textLink}>
      {t('family.backToAccount')}
    </Link>
  );

  if (loadFailed) {
    return (
      <Page>
        <PageTitle>{t('family.loadFailedTitle')}</PageTitle>
        <Message kind="error">{t('auth.tryLater')}</Message>
        {back}
      </Page>
    );
  }
  if (child === undefined) return null;
  if (child === null) {
    return (
      <Page>
        <PageTitle>{t('family.notFound')}</PageTitle>
        {back}
      </Page>
    );
  }

  const isOwner = guardians.some((g) => g.is_me && g.role === 'owner');
  const reload = () => setRefresh((n) => n + 1);
  const agree = async () => {
    const { error } = await client.rpc('record_consent', { p_child: childId, p_consent_version: PRIVACY_NOTICE_VERSION });
    setConsentFailed(!!error);
    if (!error) reload();
  };

  return (
    <Page>
      <PageTitle>{child.nickname}</PageTitle>
      <p className="text-lg">{t('auth.ageBandValue', { band: child.age_band })}</p>
      {!consentCurrent && (
        <section className="flex flex-col gap-3 rounded-2xl border-2 border-primary bg-white p-4">
          <h2 className="text-2xl font-bold">{t('family.consentTitle')}</h2>
          <p className="text-lg">{t('family.consentBody', { name: child.nickname })}</p>
          <Link to="/privacy" className={textLink}>
            {t('family.consentRead')}
          </Link>
          {consentFailed && <Message kind="error">{t('family.consentFailed')}</Message>}
          <BigButton onClick={() => void agree()}>{t('family.consentAgree')}</BigButton>
        </section>
      )}
      <nav aria-label={t('plan.dailyLife')} className="flex flex-col gap-3">
        <BigLink to={`/account/child/${childId}/plan`}>
          <span aria-hidden="true">🧭</span>
          {t('plan.linkToday')}
        </BigLink>
        <BigLink to={`/account/child/${childId}/routines`} variant="secondary">
          <span aria-hidden="true">✅</span>
          {t('plan.linkRoutines')}
        </BigLink>
        <BigLink to={`/account/child/${childId}/progress`} variant="secondary">
          <span aria-hidden="true">📈</span>
          {t('plan.linkProgress')}
        </BigLink>
        <BigLink to={`/account/child/${childId}/support`} variant="secondary">
          <span aria-hidden="true">🧡</span>
          {t('plan.linkSupport')}
        </BigLink>
      </nav>
      <ChildSummary childId={childId} nickname={child.nickname} isOwner={isOwner} />
      <GuardianList childId={childId} guardians={guardians} isOwner={isOwner} onChange={reload} />
      <ChildDevices childId={childId} isOwner={isOwner} myId={session.user.id} />
      {isOwner && <InviteCaregiver childId={childId} onInvited={reload} />}
      {isOwner && invitations.length > 0 && <PendingInvitations invitations={invitations} onChange={reload} />}
      {isOwner && <RemoveChild childId={childId} nickname={child.nickname} onRemoved={() => navigate('/account', { replace: true })} />}
      {back}
    </Page>
  );
}

function GuardianList({ childId, guardians, isOwner, onChange }: { childId: string; guardians: Guardian[]; isOwner: boolean; onChange: () => void }) {
  const { t } = useTranslation();
  const { client } = useAuth();
  const navigate = useNavigate();
  const [failed, setFailed] = useState(false);

  const remove = async (g: Guardian) => {
    const { error } = await client!.rpc('remove_guardian', { p_child: childId, p_parent: g.parent_id });
    if (error) return setFailed(true);
    if (g.is_me) navigate('/account', { replace: true });
    else onChange();
  };

  return (
    <section className="flex flex-col gap-3">
      <h2 className={sectionTitle}>{t('family.guardiansTitle')}</h2>
      <ul className="flex flex-col gap-2">
        {guardians.map((g) => {
          const name = g.is_me ? t('family.you') : (g.email ?? t('family.anotherAdult'));
          return (
            <li key={g.parent_id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-white px-4 py-3">
              <span className="text-lg">
                <span className="font-semibold">{name}</span> · {t(`family.role.${g.role}`)}
              </span>
              {g.role === 'caregiver' && (isOwner || g.is_me) && (
                <button
                  type="button"
                  className={smallButton}
                  onClick={() => void remove(g)}
                  aria-label={g.is_me ? undefined : t('family.removeNamed', { name })}
                >
                  {g.is_me ? t('family.leave') : t('family.remove')}
                </button>
              )}
            </li>
          );
        })}
      </ul>
      {failed && <Message kind="error">{t('auth.tryLater')}</Message>}
    </section>
  );
}

function InviteCaregiver({ childId, onInvited }: { childId: string; onInvited: () => void }) {
  const { t } = useTranslation();
  const { client } = useAuth();
  const linkId = useId();
  const [email, setEmail] = useState('');
  const [link, setLink] = useState('');
  const [copied, setCopied] = useState(false);
  const [problem, setProblem] = useState<'' | 'email' | 'cannot' | 'limit' | 'policy' | 'failed'>('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const value = email.trim();
    if (!/^\S+@\S+\.\S+$/.test(value)) return setProblem('email');
    setBusy(true);
    const { data, error } = await client!.rpc('create_invitation', { p_child: childId, p_email: value });
    setBusy(false);
    if (error) {
      const known: Record<string, typeof problem> = { '22023': 'email', P0004: 'cannot', P0001: 'limit', P0003: 'policy' };
      return setProblem(known[error.code] ?? 'failed');
    }
    setProblem('');
    setEmail('');
    setCopied(false);
    setLink(inviteLink(data as string));
    onInvited();
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
    } catch {
      // Clipboard refused: the link stays selectable in the box.
    }
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-4 rounded-xl bg-white p-4" noValidate>
      <h2 className={sectionTitle}>{t('family.inviteTitle')}</h2>
      <p className="text-lg">{t('family.inviteIntro')}</p>
      <Field label={t('family.inviteEmail')} type="email" value={email} onChange={setEmail} autoComplete="off" />
      {problem === 'email' && <Message kind="error">{t('auth.emailInvalid')}</Message>}
      {problem === 'cannot' && <Message kind="error">{t('family.inviteCannot')}</Message>}
      {problem === 'limit' && <Message kind="error">{t('family.inviteLimit')}</Message>}
      {problem === 'policy' && <Message kind="error">{t('family.policyChanged')}</Message>}
      {problem === 'failed' && <Message kind="error">{t('auth.tryLater')}</Message>}
      <SubmitButton busy={busy}>{t('family.createLink')}</SubmitButton>
      {link && (
        <div className="flex flex-col gap-2 rounded-xl bg-accent p-4">
          <p role="status" className="font-semibold">
            {t('family.linkReady')}
          </p>
          <label htmlFor={linkId} className="font-bold">
            {t('family.linkLabel')}
          </label>
          <input id={linkId} readOnly value={link} onFocus={(e) => e.target.select()} className={input} />
          <button type="button" className={smallButton} onClick={() => void copy()}>
            {copied ? t('family.copied') : t('family.copy')}
          </button>
        </div>
      )}
    </form>
  );
}

function PendingInvitations({ invitations, onChange }: { invitations: Invitation[]; onChange: () => void }) {
  const { t, i18n } = useTranslation();
  const { client } = useAuth();
  const [failed, setFailed] = useState(false);

  const revoke = async (id: string) => {
    const { error } = await client!.rpc('revoke_invitation', { p_invitation: id });
    if (error) setFailed(true);
    else onChange();
  };

  return (
    <section className="flex flex-col gap-3">
      <h2 className={sectionTitle}>{t('family.pendingTitle')}</h2>
      <ul className="flex flex-col gap-2">
        {invitations.map((i) => (
          <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-white px-4 py-3">
            <span className="text-lg">
              <span className="font-semibold">{i.invitee_email}</span> ·{' '}
              {t('family.expires', { date: new Date(i.expires_at).toLocaleDateString(i18n.language) })}
            </span>
            <button
              type="button"
              className={smallButton}
              onClick={() => void revoke(i.id)}
              aria-label={t('family.cancelInviteNamed', { email: i.invitee_email ?? '' })}
            >
              {t('family.cancelInvite')}
            </button>
          </li>
        ))}
      </ul>
      {failed && <Message kind="error">{t('auth.tryLater')}</Message>}
    </section>
  );
}

function RemoveChild({ childId, nickname, onRemoved }: { childId: string; nickname: string; onRemoved: () => void }) {
  const { t } = useTranslation();
  const { client, session } = useAuth();
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [problem, setProblem] = useState<'' | 'password' | 'failed'>('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    // The server accepts removal only within 10 minutes of a password sign-in, so sign in again first.
    const again = await client!.auth.signInWithPassword({ email: session?.user.email ?? '', password });
    if (again.error) {
      setBusy(false);
      return setProblem('password');
    }
    const { error } = await client!.rpc('delete_child', { p_child: childId });
    setBusy(false);
    if (error) return setProblem('failed');
    onRemoved();
  };

  return (
    <section className="flex flex-col gap-3 rounded-xl border-2 border-red-800 bg-white p-4">
      <h2 className={sectionTitle}>{t('family.removeTitle', { name: nickname })}</h2>
      <p className="text-lg">{t('family.removeBody')}</p>
      {!open ? (
        <BigButton variant="secondary" onClick={() => setOpen(true)}>
          {t('family.removeStart', { name: nickname })}
        </BigButton>
      ) : (
        <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
          <Field label={t('family.confirmPassword')} type="password" value={password} onChange={setPassword} autoComplete="current-password" />
          {problem === 'password' && <Message kind="error">{t('family.passwordWrong')}</Message>}
          {problem === 'failed' && <Message kind="error">{t('auth.tryLater')}</Message>}
          <SubmitButton busy={busy}>{t('family.removeConfirm', { name: nickname })}</SubmitButton>
        </form>
      )}
    </section>
  );
}

export function AcceptInvite() {
  const { t } = useTranslation();
  const { token = '' } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const { client, session, adult, loading } = useAuth();
  const [agreed, setAgreed] = useState(false);
  const [problem, setProblem] = useState<'' | 'consent' | 'invalid' | 'policy' | 'failed'>('');
  const [busy, setBusy] = useState(false);

  if (!client) return <Unavailable />;
  if (loading) return null;

  if (!adult || !session) {
    return (
      <Page>
        <PageTitle>{t('family.acceptTitle')}</PageTitle>
        <p className="text-lg">{t('family.acceptSignIn')}</p>
        <BigLink to="/signin" state={{ from: location.pathname }}>
          {t('auth.signIn')}
        </BigLink>
        <p className="text-lg">{t('family.acceptNewAccount')}</p>
        <Link to="/signup" className={textLink}>
          {t('auth.createAccount')}
        </Link>
      </Page>
    );
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!agreed) return setProblem('consent');
    setBusy(true);
    const { data, error } = await client.rpc('accept_invitation', { p_token: token, p_consent_version: PRIVACY_NOTICE_VERSION });
    setBusy(false);
    if (error) {
      const known: Record<string, typeof problem> = { P0002: 'invalid', P0003: 'policy' };
      return setProblem(known[error.code] ?? 'failed');
    }
    // Replacing the history entry also drops the used token from the back button.
    navigate(`/account/child/${data as string}`, { replace: true });
  };

  return (
    <Page>
      <PageTitle>{t('family.acceptTitle')}</PageTitle>
      <p className="text-lg">{t('family.acceptIntro', { email: session.user.email ?? '' })}</p>
      <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
        <ConsentCheck checked={agreed} onChange={setAgreed} label={t('family.consentCaregiver')} />
        {problem === 'consent' && <Message kind="error">{t('family.consentNeeded')}</Message>}
        {problem === 'invalid' && <Message kind="error">{t('family.inviteInvalid')}</Message>}
        {problem === 'policy' && <Message kind="error">{t('family.policyChanged')}</Message>}
        {problem === 'failed' && <Message kind="error">{t('auth.tryLater')}</Message>}
        <SubmitButton busy={busy}>{t('family.accept')}</SubmitButton>
      </form>
    </Page>
  );
}
