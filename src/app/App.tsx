import { HashRouter, Link, Outlet, Route, Routes } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { SettingsProvider } from './settings';
import { DemoBanner } from '../components/ui';
import { ChildHome, ChildLayout, SessionEnd } from '../features/child/ChildScreens';
import { Mission } from '../features/adventure/Mission';
import { Routine } from '../features/routines/Routine';
import { Feelings } from '../features/feelings/Feelings';
import { ParentDemo } from '../features/parent/ParentDemo';
import { Landing, NotFound, Privacy, SettingsScreen } from '../features/public/PublicScreens';
import { RewardsProvider } from '../features/rewards/RewardsProvider';
import { AuthProvider } from '../features/auth/AuthProvider';
import { SyncProvider } from '../features/sync/SyncProvider';
import { UpdateBanner } from './PwaScreens';
import { AcceptInvite, ChildDetails } from '../features/auth/FamilyScreens';
import { LinkDevice } from '../features/devices/DeviceScreens';
import { Setup } from '../features/onboarding/Setup';
import { ContentReview } from '../features/review/ContentReview';
import { TodayPlan } from '../features/plans/TodayPlan';
import { Progress } from '../features/progress/Progress';
import { Suggestions } from '../features/adapt/Suggestions';
import { AcademyList, DemoLesson, LessonPage } from '../features/academy/Academy';
import { ParentRoutines } from '../features/routines/ParentRoutines';
import { DemoRoutineCard, RoutineCardPage } from '../features/routines/RoutineCard';
import {
  Account,
  ForgotPassword,
  RecoveryRedirect,
  ResetPassword,
  SignIn,
  SignUp,
} from '../features/auth/AuthScreens';
import { Treasure } from '../features/rewards/Treasure';

function SiteLayout() {
  const { t } = useTranslation();
  const link = 'rounded-lg px-3 py-2 font-semibold underline';
  return (
    <div className="flex min-h-dvh flex-col">
      <DemoBanner />
      <UpdateBanner />
      <RecoveryRedirect />
      <Outlet />
      <footer className="flex flex-wrap justify-center gap-2 px-4 py-4 print:hidden">
        <Link to="/" className={link}>
          {t('nav.start')}
        </Link>
        <Link to="/settings" className={link}>
          {t('nav.settings')}
        </Link>
        <Link to="/privacy" className={link}>
          {t('nav.privacy')}
        </Link>
      </footer>
    </div>
  );
}

// Hash routing works on GitHub Pages without server rewrites (plan 15). Auth will use PKCE so that sign-in
// redirects return a code in the query string and never compete with the hash route (plan 15.6).
export function AppRoutes() {
  return (
    <Routes>
      <Route element={<SiteLayout />}>
        <Route index element={<Landing />} />
        <Route path="child" element={<ChildLayout />}>
          <Route index element={<ChildHome />} />
          <Route path="adventure" element={<Mission />} />
          <Route path="routines" element={<Routine />} />
          <Route path="feelings" element={<Feelings />} />
          <Route path="treasure" element={<Treasure />} />
          <Route path="done" element={<SessionEnd />} />
        </Route>
        <Route path="parent" element={<ParentDemo />} />
        <Route path="parent/card/:name" element={<DemoRoutineCard />} />
        <Route path="parent/academy" element={<DemoLesson />} />
        <Route path="account/child/:childId/progress" element={<Progress />} />
        <Route path="account/child/:childId/support" element={<Suggestions />} />
        <Route path="academy" element={<AcademyList />} />
        <Route path="academy/:lessonId" element={<LessonPage />} />
        <Route path="signin" element={<SignIn />} />
        <Route path="signup" element={<SignUp />} />
        <Route path="forgot" element={<ForgotPassword />} />
        <Route path="reset" element={<ResetPassword />} />
        <Route path="account" element={<Account />} />
        <Route path="account/child/:childId" element={<ChildDetails />} />
        <Route path="account/child/:childId/setup" element={<Setup />} />
        <Route path="account/child/:childId/plan" element={<TodayPlan />} />
        <Route path="account/child/:childId/routines" element={<ParentRoutines />} />
        <Route path="account/child/:childId/routines/:routineId/print" element={<RoutineCardPage />} />
        <Route path="invite/:token" element={<AcceptInvite />} />
        <Route path="link-device" element={<LinkDevice />} />
        <Route path="review" element={<ContentReview />} />
        <Route path="settings" element={<SettingsScreen />} />
        <Route path="privacy" element={<Privacy />} />
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  );
}

export function App() {
  return (
    <SettingsProvider>
      <AuthProvider>
        <SyncProvider>
          <RewardsProvider>
            <HashRouter>
              <AppRoutes />
            </HashRouter>
          </RewardsProvider>
        </SyncProvider>
      </AuthProvider>
    </SettingsProvider>
  );
}
