import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import './index.css';
import { App } from './app/App';
import { loadSettings } from './app/settings';
import { initI18n } from './i18n';
import { offerUpdate, watchInstall } from './app/pwa';

// Translations must be ready before the first render.
initI18n(loadSettings().language);

// A new version is never switched in by itself, which could reload the page in the middle of a child's
// activity; the app offers it instead. It also starts on its own once every FocusQuest tab is closed.
const updateServiceWorker = registerSW({
  onNeedRefresh: () => offerUpdate(() => void updateServiceWorker(true)),
});
watchInstall();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
