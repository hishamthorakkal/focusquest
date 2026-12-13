import { defineConfig } from 'vitest/config';
import type { Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

// GitHub project Pages serve the site under /<repository-name>/. CI sets FQ_BASE from the repository name.
const base = process.env.FQ_BASE ?? '/focusquest/';

// GitHub Pages cannot send response headers, so the policy is set with a meta tag (plan 15.6).
// Add the Supabase project URL to connect-src when the backend arrives in week 2.
// frame-ancestors cannot be set from a meta tag; that needs the later commercial host.
const contentSecurityPolicy = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self'",
  "manifest-src 'self'",
  "worker-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join('; ');

// Only in production builds: the dev server injects inline scripts that this policy would block.
function injectContentSecurityPolicy(): Plugin {
  return {
    name: 'fq-content-security-policy',
    apply: 'build',
    transformIndexHtml: (html) =>
      html.replace(
        '<!-- content-security-policy -->',
        `<meta http-equiv="Content-Security-Policy" content="${contentSecurityPolicy}" />`,
      ),
  };
}

export default defineConfig({
  base,
  plugins: [
    react(),
    tailwindcss(),
    injectContentSecurityPolicy(),
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: 'script',
      manifest: {
        name: 'FocusQuest',
        short_name: 'FocusQuest',
        description: 'Discover your everyday superpowers.',
        start_url: base,
        scope: base,
        display: 'standalone',
        background_color: '#ffffff',
        theme_color: '#1f6f43',
        icons: [{ src: 'icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' }],
      },
      workbox: {
        // Public build assets only. Never add runtime caching for API responses (plan 15.6).
        globPatterns: ['**/*.{js,css,html,svg,woff2}'],
      },
    }),
  ],
  test: {
    environment: 'jsdom',
    include: ['tests/**/*.test.{ts,tsx}'],
    setupFiles: ['tests/setup.ts'],
  },
});
