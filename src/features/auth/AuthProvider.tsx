import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import type { Session, SupabaseClient } from '@supabase/supabase-js';
import { clearAuthParams, supabase } from '../../services/supabase';

interface AuthContextValue {
  client: SupabaseClient | null;
  session: Session | null;
  // A signed-in parent or caregiver, as opposed to a child device's anonymous session.
  adult: boolean;
  // A child device: signed in anonymously (plan 15.1). Linked or not; the server decides what it sees.
  device: boolean;
  loading: boolean;
  // True after arriving from a password reset email, until a new password is set.
  recovering: boolean;
  // Set when an auth redirect came back with an error, for example an expired link.
  redirectError: boolean;
  finishRecovery: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children, client = supabase }: { children: ReactNode; client?: SupabaseClient | null }) {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(client !== null);
  const [recovering, setRecovering] = useState(false);
  const [redirectError] = useState(() => new URLSearchParams(window.location.search).has('error'));

  useEffect(() => {
    if (!client) return;
    if (redirectError) clearAuthParams();

    let active = true;
    void client.auth.getSession().then(({ data }) => {
      if (!active) return;
      setSession(data.session);
      setLoading(false);
    });
    const { data } = client.auth.onAuthStateChange((event, next) => {
      setSession(next);
      if (event === 'PASSWORD_RECOVERY') setRecovering(true);
      if (event === 'SIGNED_IN' || event === 'PASSWORD_RECOVERY') clearAuthParams();
    });
    return () => {
      active = false;
      data.subscription.unsubscribe();
    };
  }, [client, redirectError]);

  return (
    <AuthContext.Provider
      value={{
        client,
        session,
        adult: !!session && !session.user.is_anonymous,
        device: !!session?.user.is_anonymous,
        loading,
        recovering,
        redirectError,
        finishRecovery: () => setRecovering(false),
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const value = useContext(AuthContext);
  if (!value) throw new Error('useAuth must be used inside AuthProvider');
  return value;
}
