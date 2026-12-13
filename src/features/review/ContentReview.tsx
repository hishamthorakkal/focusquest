import { useEffect, useId, useState, type FormEvent } from 'react';
import { Navigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Page, PageTitle } from '../../components/ui';
import { useAuth } from '../auth/AuthProvider';
import { Field, Message, SubmitButton, Unavailable, input } from '../auth/AuthScreens';
import {
  contentKinds,
  contentProblems,
  interventionIdPattern,
  reviewStages,
  type ContentBody,
  type ContentKind,
  type ContentProblem,
  type ReviewStage,
} from '../../content/schema';

interface Review {
  stage: ReviewStage;
  decision: 'approved' | 'changes_requested';
  at: string;
  mine: boolean;
}

interface QueueItem {
  id: string;
  intervention_id: string;
  version: number;
  kind: ContentKind;
  content: ContentBody;
  status: 'in_review' | 'approved' | 'changes_requested';
  is_published: boolean;
  created_at: string;
  mine: boolean;
  reviews: Review[];
}

const roleForStage: Record<ReviewStage, string> = {
  clinical: 'clinical_reviewer',
  safety: 'safety_reviewer',
  language: 'language_reviewer',
  accessibility: 'accessibility_reviewer',
};

const smallButton = 'min-h-12 rounded-xl border-2 border-primary px-4 font-semibold';
const primaryButton = 'min-h-12 rounded-xl bg-primary px-4 font-semibold text-primary-ink';

// Restricted content review (plan section 15.7): staff only. Every decision goes through the
// server functions, which enforce the rules; this screen only offers what the server will accept.
export function ContentReview() {
  const { t } = useTranslation();
  const { client, session, adult, loading } = useAuth();
  const [roles, setRoles] = useState<string[] | undefined>(undefined);
  const [items, setItems] = useState<QueueItem[]>([]);
  const [refresh, setRefresh] = useState(0);
  const [notice, setNotice] = useState<{ kind: 'error' | 'info'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!client || !adult) return;
    let active = true;
    void (async () => {
      const mine = await client.rpc('my_staff_roles');
      const queue = await client.rpc('content_review_queue');
      if (!active) return;
      setRoles(((mine.data as string[] | null) ?? []).slice());
      setItems((queue.data as QueueItem[] | null) ?? []);
    })();
    return () => {
      active = false;
    };
  }, [client, adult, refresh]);

  if (!client) return <Unavailable />;
  if (loading) return null;
  if (!adult || !session) return <Navigate to="/signin" replace state={{ from: '/review' }} />;
  if (roles === undefined) return null;
  if (roles.length === 0) {
    return (
      <Page>
        <PageTitle>{t('review.title')}</PageTitle>
        <p className="text-lg">{t('review.staffOnly')}</p>
      </Page>
    );
  }

  const errorText = (code: string | undefined) => {
    if (code === 'P0005') return t('review.errors.signInAgain');
    if (code === '55000') return t('review.errors.alreadyDecided');
    if (code === '42501') return t('review.errors.notAllowed');
    if (code === '23514' || code === '22023') return t('review.errors.invalid');
    return t('auth.tryLater');
  };

  const run = async (fn: string, args: Record<string, unknown>, done: string) => {
    setBusy(true);
    const { error } = await client.rpc(fn, args);
    setBusy(false);
    setNotice(error ? { kind: 'error', text: errorText(error.code) } : { kind: 'info', text: done });
    setRefresh((n) => n + 1);
    return !error;
  };

  const isAdmin = roles.includes('admin');
  const groups = (['in_review', 'approved', 'changes_requested'] as const).map((status) => ({
    status,
    items: items.filter((i) => i.status === status),
  }));

  return (
    <Page>
      <PageTitle>{t('review.title')}</PageTitle>
      <p className="text-lg">{t('review.intro')}</p>
      <p>{t('review.yourRoles', { roles: roles.map((r) => t(`review.roles.${r}`)).join(', ') })}</p>
      {notice && <Message kind={notice.kind}>{notice.text}</Message>}

      {groups.map(({ status, items: list }) => (
        <section key={status} className="flex flex-col gap-3">
          <h2 className="text-2xl font-bold">{t(`review.groups.${status}`)}</h2>
          {list.length === 0 && <p>{t('review.none')}</p>}
          {list.map((item) => (
            <ItemCard
              key={item.id}
              item={item}
              roles={roles}
              busy={busy}
              otherPublished={items.some((o) => o.intervention_id === item.intervention_id && o.is_published && o.id !== item.id)}
              onReview={(stage, decision) =>
                void run('record_content_review', { p_version: item.id, p_stage: stage, p_decision: decision }, t('review.saved'))
              }
              onPublish={() => void run('publish_content_version', { p_version: item.id }, t('review.published'))}
              onUnpublish={() => void run('unpublish_content', { p_intervention: item.intervention_id }, t('review.unpublished'))}
              isAdmin={isAdmin}
            />
          ))}
        </section>
      ))}

      {isAdmin && <SubmitForm busy={busy} onSubmit={(args) => run('submit_content_version', args, t('review.submitted'))} />}
    </Page>
  );
}

function ItemCard({
  item,
  roles,
  isAdmin,
  busy,
  otherPublished,
  onReview,
  onPublish,
  onUnpublish,
}: {
  item: QueueItem;
  roles: string[];
  isAdmin: boolean;
  busy: boolean;
  otherPublished: boolean;
  onReview: (stage: ReviewStage, decision: 'approved' | 'changes_requested') => void;
  onPublish: () => void;
  onUnpublish: () => void;
}) {
  const { t } = useTranslation();
  const headingId = useId();
  const decisionFor = (stage: ReviewStage) =>
    item.reviews.find((r) => r.stage === stage && r.decision === 'changes_requested') ??
    item.reviews.find((r) => r.stage === stage);
  const c = item.content;

  return (
    <article aria-labelledby={headingId} className="flex flex-col gap-3 rounded-xl bg-white p-4">
      <h3 id={headingId} className="text-xl font-bold">
        {t('review.itemTitle', { id: item.intervention_id, version: item.version })}
      </h3>
      <p>
        {t(`review.kinds.${item.kind}`)}
        {item.is_published && <> · <strong>{t('review.isPublished')}</strong></>}
      </p>

      <div className="grid gap-3 sm:grid-cols-2">
        {(['en', 'ml'] as const).map((lang) => (
          <div key={lang} lang={lang} className="rounded-lg border-2 border-primary/30 p-3">
            <p className="font-bold">{c.title[lang]}</p>
            <ol className="list-decimal pl-6">
              {c.steps.map((s, i) => (
                <li key={i}>{s[lang]}</li>
              ))}
            </ol>
            {c.practice && (
              <p>
                <span className="font-semibold">{t('academy.practiceTitle')}:</span> {c.practice[lang]}
              </p>
            )}
          </div>
        ))}
      </div>
      <p>
        {t('review.ageBands', { bands: c.ageBands.join(', ') })}
        {(item.kind === 'mission' || item.kind === 'offline') && <> · {t('review.coins', { amount: c.coins ?? 0 })}</>}
        {item.kind === 'lesson' && <> · {t('academy.week', { week: c.week })}</>}
      </p>

      <ul className="flex flex-col gap-1">
        {reviewStages.map((stage) => {
          const r = decisionFor(stage);
          return (
            <li key={stage}>
              <span className="font-semibold">{t(`review.stages.${stage}`)}:</span>{' '}
              {r ? t(`review.decisions.${r.decision}`) : t('review.decisions.waiting')}
              {r?.mine && <> {t('review.byYou')}</>}
            </li>
          );
        })}
      </ul>

      {item.status === 'in_review' && item.mine && <p>{t('review.ownSubmission')}</p>}
      {item.status === 'in_review' && !item.mine && (
        <div className="flex flex-wrap gap-2">
          {reviewStages
            .filter((stage) => roles.includes(roleForStage[stage]) && !decisionFor(stage))
            .map((stage) => (
              <span key={stage} className="flex flex-wrap gap-2">
                <button type="button" disabled={busy} className={primaryButton} onClick={() => onReview(stage, 'approved')}>
                  {t('review.approve', { stage: t(`review.stages.${stage}`) })}
                </button>
                <button type="button" disabled={busy} className={smallButton} onClick={() => onReview(stage, 'changes_requested')}>
                  {t('review.requestChanges', { stage: t(`review.stages.${stage}`) })}
                </button>
              </span>
            ))}
        </div>
      )}

      {isAdmin && item.status === 'approved' && (
        <div className="flex flex-wrap gap-2">
          {item.is_published ? (
            <button type="button" disabled={busy} className={smallButton} onClick={onUnpublish}>
              {t('review.unpublish')}
            </button>
          ) : (
            <button type="button" disabled={busy} className={primaryButton} onClick={onPublish}>
              {otherPublished ? t('review.rollBack') : t('review.publish')}
            </button>
          )}
        </div>
      )}
    </article>
  );
}

function SubmitForm({
  busy,
  onSubmit,
}: {
  busy: boolean;
  onSubmit: (args: { p_intervention: string; p_kind: ContentKind; p_content: unknown }) => Promise<boolean>;
}) {
  const { t } = useTranslation();
  const kindId = useId();
  const bodyId = useId();
  const [itemId, setItemId] = useState('');
  const [kind, setKind] = useState<ContentKind>('mission');
  const [text, setText] = useState('');
  const [problems, setProblems] = useState<(ContentProblem | 'json' | 'id')[]>([]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const found: (ContentProblem | 'json' | 'id')[] = [];
    if (!interventionIdPattern.test(itemId)) found.push('id');
    let parsed: unknown = null;
    try {
      parsed = JSON.parse(text);
    } catch {
      found.push('json');
    }
    if (!found.includes('json')) found.push(...contentProblems(kind, parsed));
    setProblems(found);
    if (found.length > 0) return;
    if (await onSubmit({ p_intervention: itemId, p_kind: kind, p_content: parsed })) setText('');
  };

  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-2xl font-bold">{t('review.submitTitle')}</h2>
      <p>{t('review.submitIntro')}</p>
      <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
        <Field label={t('review.itemId')} value={itemId} onChange={setItemId} autoComplete="off" help={t('review.itemIdHelp')} />
        <div className="flex flex-col gap-1">
          <label htmlFor={kindId} className="text-lg font-semibold">
            {t('review.kind')}
          </label>
          <select id={kindId} value={kind} onChange={(e) => setKind(e.target.value as ContentKind)} className={input}>
            {contentKinds.map((k) => (
              <option key={k} value={k}>
                {t(`review.kinds.${k}`)}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor={bodyId} className="text-lg font-semibold">
            {t('review.body')}
          </label>
          <textarea
            id={bodyId}
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={10}
            spellCheck={false}
            className="w-full rounded-xl border-2 border-primary bg-white p-3 font-mono"
          />
        </div>
        {problems.length > 0 && (
          <div role="alert" className="rounded-xl bg-red-50 px-4 py-3 font-semibold text-red-800">
            <p>{t('review.problemsTitle')}</p>
            <ul className="list-disc pl-6">
              {problems.map((p) => (
                <li key={p}>{t(`review.problems.${p}`)}</li>
              ))}
            </ul>
          </div>
        )}
        <SubmitButton busy={busy}>{t('review.submit')}</SubmitButton>
      </form>
    </section>
  );
}
