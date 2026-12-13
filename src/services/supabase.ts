import { createClient, type SupabaseClient } from '@supabase/supabase-js';

// Public configuration, not secrets (plan 15.6). When either value is missing, the app runs as the
// synthetic demo and account features say they are not available yet.
const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const publishableKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined;

export const supabase: SupabaseClient | null =
  url && publishableKey
    ? createClient(url, publishableKey, {
        auth: {
          // PKCE returns ?code= in the query string, so redirects never collide with the hash router
          // and no token ever appears in a URL (plan 15.6).
          flowType: 'pkce',
          detectSessionInUrl: true,
          persistSession: true,
          autoRefreshToken: true,
        },
      })
    : null;

// Where Supabase sends people back to after email links. Must be in the project's redirect allow-list.
export function appUrl() {
  return `${window.location.origin}${import.meta.env.BASE_URL}`;
}

// Removes ?code=… or ?error=… left by an auth redirect, keeping the current hash route.
export function clearAuthParams() {
  const { pathname, search, hash } = window.location;
  if (!search) return;
  window.history.replaceState(null, '', `${pathname}${hash}`);
}
