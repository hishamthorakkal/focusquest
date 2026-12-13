import { useEffect, useId, useState, type FormEvent, type ReactNode } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { BigButton, BigLink, Page, PageTitle } from '../../components/ui';
import { appUrl } from '../../services/supabase';
import { useAuth } from './AuthProvider';
import { PRIVACY_NOTICE_VERSION } from './policy';
import { useSync } from '../sync/SyncProvider';

// Mirrors the server rule in supabase/config.jsonc: at least 10 characters with letters and digits.
export function passwordIsAcceptable(password: string) {
  return password.length >= 10 && /[a-z]/i.test(password) && /\d/.test(password);
}

export const input = 'min-h-14 w-full rounded-xl border-2 border-primary bg-white px-4 text-lg';
export const textLink = 'font-semibold underline';

export function Field({
  label,
  type = 'text',
  value,
  onChange,
  autoComplete,
  help,
  required = true,
}: {
  label: string;
  type?: string;
  value: string;
  onChange: (value: string) => void;
  autoComplete: string;
  help?: string;
  required?: boolean;
}) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-lg font-bold">
        {label}
      </label>
      <input
        id={id}
        type={type}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        autoComplete={autoComplete}
        aria-describedby={help ? `${id}-help` : undefined}
        className={input}
        required={required}
      />
      {help && (
        <p id={`${id}-help`} className="text-base">
          {help}
        </p>
      )}
    </div>
  );
}

export function Message({ kind, children }: { kind: 'error' | 'info'; children: ReactNode }) {
  return kind === 'error' ? (
    <p role="alert" className="rounded-xl bg-red-50 px-4 py-3 font-semibold text-red-800">
      {children}
    </p>
  ) : (
    <p role="status" className="rounded-xl bg-accent px-4 py-3 font-semibold">
      {children}
    </p>
  );
}

export function Unavailable() {
  const { t } = useTranslation();
  return (
    <Page>
      <PageTitle>{t('auth.unavailableTitle')}</PageTitle>
      <p className="text-lg">{t('auth.unavailableBody')}</p>
      <BigLink to="/parent" variant="secondary">
        {t('landing.parent')}
      </BigLink>
    </Page>
  );
}

export function SubmitButton({ busy, children }: { busy: boolean; children: ReactNode }) {
  return (
    <button
      type="submit"
      disabled={busy}
      aria-busy={busy}
      className="flex min-h-16 w-full items-center justify-center rounded-2xl bg-primary px-6 py-4 text-xl font-bold text-primary-ink disabled:opacity-60"
    >
      {children}
    </button>
  );
}

// A checkbox the guardian must tick; the notice link sits beside the label, not inside it.
export function ConsentCheck({ checked, onChange, label }: { checked: boolean; onChange: (value: boolean) => void; label: string }) {
  const { t } = useTranslation();
  const id = useId();
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-start gap-3">
        <input id={id} type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="mt-1 h-6 w-6 shrink-0" />
        <label htmlFor={id} className="text-lg">
          {label}
        </label>
      </div>
      <Link to="/privacy" className={`${textLink} ml-9`}>
        {t('family.readNotice')}
      </Link>
    </div>
  );
}

// Where to go after signing in: back to the page that asked (such as an invitation), else the account.
function useReturnPath() {
  const from = (useLocation().state as { from?: unknown } | null)?.from;
  return typeof from === 'string' && from.startsWith('/') && !from.startsWith('//') ? from : '/account';
}

export function SignIn() {
  const { t } = useTranslation();
  const { client, adult, device, redirectError } = useAuth();
  // Signing in here replaces the child device's session, and with it anything not yet uploaded.
  const { pending } = useSync();
  const navigate = useNavigate();
  const returnPath = useReturnPath();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);

  if (!client) return <Unavailable />;
  if (adult) return <Navigate to={returnPath} replace />;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    const { error } = await client.auth.signInWithPassword({ email: email.trim(), password });
    setBusy(false);
    // One message for every failure, so the form never reveals whether an email has an account.
    if (error) setFailed(true);
    else navigate(returnPath, { replace: true });
  };

  return (
    <Page>
      <PageTitle>{t('auth.signInTitle')}</PageTitle>
      {redirectError && <Message kind="error">{t('auth.linkFailed')}</Message>}
      {device && <Message kind="info">{t('devices.signInEndsChildMode')}</Message>}
      {pending > 0 && <Message kind="error">{t('sync.signInLoses', { count: pending })}</Message>}
      <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
        <Field label={t('auth.email')} type="email" value={email} onChange={setEmail} autoComplete="email" />
        <Field label={t('auth.password')} type="password" value={password} onChange={setPassword} autoComplete="current-password" />
        {failed && <Message kind="error">{t('auth.signInFailed')}</Message>}
        <SubmitButton busy={busy}>{t('auth.signIn')}</SubmitButton>
      </form>
      <p className="flex flex-wrap gap-x-6 gap-y-2">
        <Link to="/forgot" className={textLink}>
          {t('auth.forgot')}
        </Link>
        <Link to="/signup" className={textLink}>
          {t('auth.createAccount')}
        </Link>
      </p>
    </Page>
  );
}

export function SignUp() {
  const { t } = useTranslation();
  const { client, adult } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [problem, setProblem] = useState<'' | 'email' | 'password' | 'failed'>('');
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);

  if (!client) return <Unavailable />;
  if (adult) return <Navigate to="/account" replace />;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) return setProblem('email');
    if (!passwordIsAcceptable(password)) return setProblem('password');
    setProblem('');
    setBusy(true);
    const { error } = await client.auth.signUp({
      email: email.trim(),
      password,
      options: { emailRedirectTo: appUrl() },
    });
    setBusy(false);
    // With email confirmation on, Supabase answers the same way for new and existing emails, so any
    // error here is a real failure (weak password, rate limit, network), not a hint about the account.
    if (error) return setProblem(error.code === 'weak_password' ? 'password' : 'failed');
    setSent(true);
  };

  if (sent) {
    return (
      <Page>
        <PageTitle>{t('auth.checkEmailTitle')}</PageTitle>
        <p className="text-lg">{t('auth.checkEmailBody')}</p>
      </Page>
    );
  }

  return (
    <Page>
      <PageTitle>{t('auth.signUpTitle')}</PageTitle>
      <p className="text-lg">{t('auth.signUpIntro')}</p>
      <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
        <Field label={t('auth.email')} type="email" value={email} onChange={setEmail} autoComplete="email" />
        <Field
          label={t('auth.password')}
          type="password"
          value={password}
          onChange={setPassword}
          autoComplete="new-password"
          help={t('auth.passwordRule')}
        />
        {problem === 'email' && <Message kind="error">{t('auth.emailInvalid')}</Message>}
        {problem === 'password' && <Message kind="error">{t('auth.passwordInvalid')}</Message>}
        {problem === 'failed' && <Message kind="error">{t('auth.tryLater')}</Message>}
        <SubmitButton busy={busy}>{t('auth.createAccount')}</SubmitButton>
      </form>
      <Link to="/signin" className={textLink}>
        {t('auth.haveAccount')}
      </Link>
    </Page>
  );
}

export function ForgotPassword() {
  const { t } = useTranslation();
  const { client } = useAuth();
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);

  if (!client) return <Unavailable />;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    await client.auth.resetPasswordForEmail(email.trim(), { redirectTo: appUrl() });
    setBusy(false);
    // Same message whether or not the email has an account.
    setSent(true);
  };

  return (
    <Page>
      <PageTitle>{t('auth.forgotTitle')}</PageTitle>
      {sent ? (
        <Message kind="info">{t('auth.forgotSent')}</Message>
      ) : (
        <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
          <Field label={t('auth.email')} type="email" value={email} onChange={setEmail} autoComplete="email" />
          <SubmitButton busy={busy}>{t('auth.sendLink')}</SubmitButton>
        </form>
      )}
      <Link to="/signin" className={textLink}>
        {t('auth.signIn')}
      </Link>
    </Page>
  );
}

export function ResetPassword() {
  const { t } = useTranslation();
  const { client, session, loading, recovering, finishRecovery } = useAuth();
  const navigate = useNavigate();
  const [password, setPassword] = useState('');
  const [problem, setProblem] = useState<'' | 'password' | 'failed'>('');
  const [busy, setBusy] = useState(false);

  if (!client) return <Unavailable />;
  if (loading) return null;
  if (!recovering || !session) return <Navigate to="/forgot" replace />;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!passwordIsAcceptable(password)) return setProblem('password');
    setBusy(true);
    const { error } = await client.auth.updateUser({ password });
    setBusy(false);
    if (error) return setProblem(error.code === 'weak_password' ? 'password' : 'failed');
    finishRecovery();
    navigate('/account', { replace: true });
  };

  return (
    <Page>
      <PageTitle>{t('auth.resetTitle')}</PageTitle>
      <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
        <Field
          label={t('auth.newPassword')}
          type="password"
          value={password}
          onChange={setPassword}
          autoComplete="new-password"
          help={t('auth.passwordRule')}
        />
        {problem === 'password' && <Message kind="error">{t('auth.passwordInvalid')}</Message>}
        {problem === 'failed' && <Message kind="error">{t('auth.tryLater')}</Message>}
        <SubmitButton busy={busy}>{t('auth.savePassword')}</SubmitButton>
      </form>
    </Page>
  );
}

interface ChildRow {
  id: string;
  nickname: string;
  age_band: string;
  theme: string;
}

const ageBands = ['5-6', '7-8', '9-10'] as const;

export function Account() {
  const { t } = useTranslation();
  const { client, session, adult, loading } = useAuth();
  const navigate = useNavigate();
  const [children, setChildren] = useState<ChildRow[] | null>(null);
  const [nickname, setNickname] = useState('');
  const [ageBand, setAgeBand] = useState<(typeof ageBands)[number]>('7-8');
  const [agreed, setAgreed] = useState(false);
  const [problem, setProblem] = useState<'' | 'nickname' | 'consent' | 'policy' | 'limit' | 'failed' | 'load'>('');
  const [busy, setBusy] = useState(false);
  const ageId = useId();

  useEffect(() => {
    if (!client || !adult) return;
    let active = true;
    void client
      .from('child_profiles')
      .select('id, nickname, age_band, theme')
      .order('created_at')
      .then(({ data, error }) => {
        if (!active) return;
        if (error) setProblem('load');
        else setChildren(data);
      });
    return () => {
      active = false;
    };
  }, [client, adult]);

  if (!client) return <Unavailable />;
  if (loading) return null;
  if (!adult || !session) return <Navigate to="/signin" replace />;

  const addChild = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = nickname.trim();
    if (trimmed.length < 1 || trimmed.length > 30) return setProblem('nickname');
    if (!agreed) return setProblem('consent');
    setBusy(true);
    const { data, error } = await client.rpc('create_child', {
      p_nickname: trimmed,
      p_age_band: ageBand,
      p_theme: 'wild',
      p_consent_version: PRIVACY_NOTICE_VERSION,
    });
    setBusy(false);
    if (error) {
      const known: Record<string, typeof problem> = { P0001: 'limit', '23514': 'nickname', P0003: 'policy' };
      return setProblem(known[error.code] ?? 'failed');
    }
    // Straight on to onboarding for the new child.
    navigate(`/account/child/${data as string}/setup`);
  };

  return (
    <Page>
      <PageTitle>{t('auth.accountTitle')}</PageTitle>
      <p className="text-lg">{t('auth.signedInAs', { email: session.user.email ?? '' })}</p>

      <section className="flex flex-col gap-3">
        <h2 className="text-2xl font-bold">{t('auth.childrenTitle')}</h2>
        {problem === 'load' && <Message kind="error">{t('auth.tryLater')}</Message>}
        {children && children.length === 0 && <p>{t('auth.noChildren')}</p>}
        {children && children.length > 0 && (
          <ul className="flex flex-col gap-2">
            {children.map((c) => (
              <li key={c.id}>
                <Link to={`/account/child/${c.id}`} className="flex min-h-14 items-center rounded-xl bg-white px-4 py-3 text-lg font-semibold underline">
                  {c.nickname} · {t('auth.ageBandValue', { band: c.age_band })}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      <BigLink to="/academy" variant="secondary">
        <span aria-hidden="true">🎓</span>
        {t('academy.title')}
      </BigLink>

      <form onSubmit={addChild} className="flex flex-col gap-4 rounded-xl bg-white p-4" noValidate>
        <h2 className="text-2xl font-bold">{t('auth.addChildTitle')}</h2>
        <Field
          label={t('auth.nickname')}
          value={nickname}
          onChange={setNickname}
          autoComplete="off"
          help={t('auth.nicknameHelp')}
        />
        <fieldset className="flex flex-col gap-2">
          <legend id={ageId} className="mb-1 text-lg font-bold">
            {t('auth.ageBand')}
          </legend>
          <div className="flex flex-wrap gap-2">
            {ageBands.map((band) => (
              <label key={band} className="flex min-h-12 items-center gap-2 rounded-xl border-2 border-primary px-4">
                <input type="radio" name="age-band" value={band} checked={ageBand === band} onChange={() => setAgeBand(band)} />
                {t('auth.ageBandValue', { band })}
              </label>
            ))}
          </div>
        </fieldset>
        <ConsentCheck checked={agreed} onChange={setAgreed} label={t('family.consentOwner')} />
        {problem === 'nickname' && <Message kind="error">{t('auth.nicknameInvalid')}</Message>}
        {problem === 'consent' && <Message kind="error">{t('family.consentNeeded')}</Message>}
        {problem === 'policy' && <Message kind="error">{t('family.policyChanged')}</Message>}
        {problem === 'limit' && <Message kind="error">{t('auth.childLimit')}</Message>}
        {problem === 'failed' && <Message kind="error">{t('auth.tryLater')}</Message>}
        <SubmitButton busy={busy}>{t('auth.addChild')}</SubmitButton>
      </form>

      <BigButton variant="secondary" onClick={() => void client.auth.signOut()}>
        {t('auth.signOut')}
      </BigButton>
    </Page>
  );
}

// Sends someone who arrived from a password reset email to the screen that sets a new password.
export function RecoveryRedirect() {
  const { recovering } = useAuth();
  const navigate = useNavigate();
  useEffect(() => {
    if (recovering) navigate('/reset', { replace: true });
  }, [recovering, navigate]);
  return null;
}
