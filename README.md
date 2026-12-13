# FocusQuest

Web-first prototype of FocusQuest, built to the FocusQuest 4.1 product and implementation plan. Section numbers in code comments refer to that plan.

**Status: week 1, gate G1.** A synthetic-data demo with no backend. All activity wording is placeholder content, not reviewed intervention content. The Malayalam strings are a draft awaiting language review. Not for use with children.

## Run locally

Requires Node 24.

```
npm install
npm run dev        # http://localhost:5173/focusquest/
npm test           # unit, interface and automated accessibility tests
npm run lint
npm run typecheck
npm run build      # production build in dist/, with the Content Security Policy
npm run preview    # serve the production build at http://localhost:4173/focusquest/
```

## Backend (Supabase)

The database schema and access rules are in `supabase/migrations`, and the auth settings in `supabase/config.jsonc`.

- `npm test` includes the account-isolation tests in `tests/db`. Locally they run on PGlite, an in-process Postgres, with a small stand-in for Supabase's auth schema, so no Docker is needed.
- CI runs the same tests against the real Supabase database.
- To try sign-in end to end, copy `.env.example` to `.env.local` and fill in a Supabase project's URL and publishable key. Without them, the app runs as the demo and the account screens say accounts are not available yet.

## Deployment

`.github/workflows/ci.yml` runs the dependency scan, lint, type check, tests and build on every push and pull request, and deploys `dist` to GitHub Pages on pushes to `main`. The site is served under `/<repository-name>/`, taken from the repository name at build time.

To enable it: push to a GitHub repository, then in **Settings → Pages** set **Source** to **GitHub Actions**. On a free GitHub plan the repository must be public, so never commit real data, secrets or `.env` files.

## Rules that apply from day one

- No real child or family data anywhere in this prototype, including fixtures (`src/demo/fixtures.ts`).
- The service worker caches public build files only; never add runtime caching for API responses.
- `localStorage` holds device preferences only (language, world, reduced motion).
- Themes change presentation only, never activities.
- Skipping, breaks and finishing for the day are always available and never cost anything.
- Coins (`src/engine/rewards.ts`) are never taken away, never bought with money and never buy screen time. Each event earns once. Coin values are placeholders pending specialist review. In the demo, coins reset when the page reloads.
