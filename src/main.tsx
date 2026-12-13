import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import { App } from './app/App';
import { loadSettings } from './app/settings';
import { initI18n } from './i18n';

// Translations must be ready before the first render.
initI18n(loadSettings().language);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
