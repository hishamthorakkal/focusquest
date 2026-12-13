import '@testing-library/jest-dom/vitest';
import { afterEach } from 'vitest';
import { cleanup } from '@testing-library/react';
import i18n from 'i18next';
import { initI18n } from '../src/i18n';

initI18n('en');

// Database tests run in the Node environment, which has no DOM or localStorage.
afterEach(() => {
  if (typeof document === 'undefined') return;
  cleanup();
  localStorage.clear();
  void i18n.changeLanguage('en');
});
