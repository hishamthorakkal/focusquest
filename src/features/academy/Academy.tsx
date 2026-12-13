import { useEffect, useId, useState } from 'react';
import { Link, Navigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Page, PageTitle } from '../../components/ui';
import { useAuth } from '../auth/AuthProvider';
import { Message, Unavailable, textLink } from '../auth/AuthScreens';
import { placeholderLesson } from '../../content/placeholder';
import type { ContentBody } from '../../content/schema';

export const practiceResults = ['tried', 'notYet', 'hard'] as const;
export type PracticeResult = (typeof practiceResults)[number];
type Status = 'started' | 'completed' | null;

interface Lesson {
  id: string;
  content: ContentBody;
}

interface Progress {
  lesson_version_id: string;
  status: 'started' | 'completed';
  practice_result: PracticeResult | null;
}

const primaryButton = 'flex min-h-16 w-full items-center justify-center rounded-2xl bg-primary px-6 py-4 text-xl font-bold text-primary-ink disabled:opacity-60';

// Parent Academy (plan section 12): short weekly lessons, each with one practice task for the week.
// Self-guided lessons are not the same as professional training, and the screen says so.
export function AcademyList() {
  const { t, i18n } = useTranslation();
  const { client, session, adult, loading } = useAuth();
  const lang = i18n.language === 'ml' ? 'ml' : 'en';
  const [lessons, setLessons] = useState<Lesson[] | undefined>(undefined);
  const [progress, setProgress] = useState<Progress[]>([]);

  useEffect(() => {
    if (!client || !adult) return;
    let active = true;
    void (async () => {
      const [list, mine] = await Promise.all([
        client.from('intervention_versions').select('id, content').eq('kind', 'lesson').eq('is_published', true),
        client.from('parent_lesson_progress').select('lesson_version_id, status, practice_result'),
      ]);
      if (!active) return;
      setProgress((mine.data as Progress[] | null) ?? []);
      setLessons(((list.data as Lesson[] | null) ?? []).sort((a, b) => (a.content.week ?? 0) - (b.content.week ?? 0)));
    })();
    return () => {
      active = false;
    };
  }, [client, adult]);

  if (!client) return <Unavailable />;
  if (loading) return null;
  if (!adult || !session) return <Navigate to="/signin" replace state={{ from: '/academy' }} />;
  if (lessons === undefined) return null;

  return (
    <Page>
      <PageTitle>{t('academy.title')}</PageTitle>
      <p className="text-lg">{t('academy.intro')}</p>
      {lessons.length === 0 ? (
        <p className="rounded-xl bg-white p-4 text-lg">{t('academy.none')}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {lessons.map((l) => {
            const status = progress.find((p) => p.lesson_version_id === l.id)?.status;
            return (
              <li key={l.id}>
                <Link to={`/academy/${l.id}`} className="flex min-h-14 flex-wrap items-center gap-2 rounded-xl bg-white px-4 py-3 text-lg">
                  <span className="font-semibold underline">{t('academy.weekTitle', { week: l.content.week, title: l.content.title[lang] })}</span>
                  <span>· {t(`academy.status.${status ?? 'notStarted'}`)}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
      <p>{t('academy.notTherapy')}</p>
      <Link to="/account" className={textLink}>
        {t('family.backToAccount')}
      </Link>
    </Page>
  );
}

export function LessonPage() {
  const { lessonId = '' } = useParams();
  const { t } = useTranslation();
  const { client, session, adult, loading } = useAuth();
  const [lesson, setLesson] = useState<Lesson | null | undefined>(undefined);
  const [status, setStatus] = useState<Status>(null);
  const [practice, setPractice] = useState<PracticeResult | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!client || !adult) return;
    let active = true;
    void (async () => {
      const [found, mine] = await Promise.all([
        client.from('intervention_versions').select('id, content').eq('id', lessonId).eq('kind', 'lesson').maybeSingle(),
        client.from('parent_lesson_progress').select('lesson_version_id, status, practice_result').eq('lesson_version_id', lessonId).maybeSingle(),
      ]);
      if (!active) return;
      const saved = mine.data as Progress | null;
      if (!found.data) return setLesson(null);
      setStatus(saved?.status ?? null);
      setPractice(saved?.practice_result ?? null);
      setLesson(found.data as Lesson);
      // Opening a lesson marks it started.
      if (!saved) {
        const { error } = await client.rpc('save_lesson_progress', { p_lesson: lessonId, p_status: 'started', p_practice: null });
        if (active && !error) setStatus('started');
      }
    })();
    return () => {
      active = false;
    };
  }, [client, adult, lessonId]);

  if (!client) return <Unavailable />;
  if (loading) return null;
  if (!adult || !session) return <Navigate to="/signin" replace state={{ from: `/academy/${lessonId}` }} />;
  if (lesson === undefined) return null;
  if (lesson === null) return <Navigate to="/academy" replace />;

  const save = async (next: { status?: Status; practice?: PracticeResult }) => {
    const { error } = await client.rpc('save_lesson_progress', {
      p_lesson: lessonId,
      p_status: next.status ?? status ?? 'started',
      p_practice: next.practice ?? null,
    });
    setFailed(Boolean(error));
    if (error) return;
    if (next.status) setStatus(next.status);
    if (next.practice) setPractice(next.practice);
  };

  return (
    <LessonView
      body={lesson.content}
      status={status}
      practice={practice}
      onRead={() => void save({ status: 'completed' })}
      onPractice={(p) => void save({ practice: p })}
      back="/academy"
      problem={failed ? t('auth.tryLater') : null}
    />
  );
}

// The public demo's lesson: the placeholder, with progress kept only on this screen.
export function DemoLesson() {
  const { t } = useTranslation();
  const [status, setStatus] = useState<Status>('started');
  const [practice, setPractice] = useState<PracticeResult | null>(null);
  return (
    <>
      <p role="note" className="mx-auto mt-4 w-full max-w-xl rounded-xl bg-accent px-4 py-3 font-semibold">
        {t('academy.demoNote')}
      </p>
      <LessonView
        body={placeholderLesson.body}
        status={status}
        practice={practice}
        onRead={() => setStatus('completed')}
        onPractice={setPractice}
        back="/parent"
        problem={null}
      />
    </>
  );
}

function LessonView({
  body,
  status,
  practice,
  onRead,
  onPractice,
  back,
  problem,
}: {
  body: ContentBody;
  status: Status;
  practice: PracticeResult | null;
  onRead: () => void;
  onPractice: (p: PracticeResult) => void;
  back: string;
  problem: string | null;
}) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language === 'ml' ? 'ml' : 'en';
  const practiceId = useId();

  return (
    <Page>
      <p className="text-lg font-semibold">{t('academy.week', { week: body.week })}</p>
      <PageTitle>{body.title[lang]}</PageTitle>
      <ol className="flex list-decimal flex-col gap-3 ps-6 text-lg">
        {body.steps.map((s, i) => (
          <li key={i}>{s[lang]}</li>
        ))}
      </ol>
      <section aria-labelledby={practiceId} className="flex flex-col gap-2 rounded-xl bg-accent p-4">
        <h2 id={practiceId} className="text-xl font-bold">
          {t('academy.practiceTitle')}
        </h2>
        <p className="text-lg">{body.practice?.[lang]}</p>
      </section>

      {status === 'completed' ? (
        <p role="status" className="text-lg font-semibold">
          {t('academy.read')}
        </p>
      ) : (
        <button type="button" onClick={onRead} className={primaryButton}>
          {t('academy.markRead')}
        </button>
      )}

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 text-xl font-bold">{t('academy.howWasPractice')}</legend>
        {practiceResults.map((r) => (
          <label key={r} className="flex min-h-12 items-center gap-3 rounded-xl border-2 border-primary bg-white px-4">
            <input type="radio" name="practice" checked={practice === r} onChange={() => onPractice(r)} className="h-5 w-5" />
            {t(`academy.practice.${r}`)}
          </label>
        ))}
        {practice === 'hard' && <p>{t('academy.hardNote')}</p>}
      </fieldset>
      {problem && <Message kind="error">{problem}</Message>}
      <p>{t('academy.notTherapy')}</p>
      <Link to={back} className={textLink}>
        {t('card.back')}
      </Link>
    </Page>
  );
}
