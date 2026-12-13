import { useEffect, useState } from 'react';
import { useAuth } from '../auth/AuthProvider';
import { themes, type ThemeId } from '../../themes';

// What child mode is showing on this device:
//   demo      no backend, or no device session: the synthetic demo child
//   linked    a device session the server still accepts, for this child
//   unlinked  a device session the server no longer accepts (revoked, expired, child removed, never linked)
//   offline   the server could not be reached; child mode carries on without the child's name
export type LinkedChild =
  | { state: 'demo' }
  | { state: 'loading' }
  | { state: 'linked'; nickname: string; theme: ThemeId }
  | { state: 'unlinked' }
  | { state: 'offline' };

export function useLinkedChild(): LinkedChild {
  const { client, device, loading } = useAuth();
  const [result, setResult] = useState<{ nickname: string; theme: string } | null | 'error' | undefined>(undefined);

  useEffect(() => {
    if (!client || !device) return;
    let active = true;
    // Row level security returns only the one child this device is linked to, or nothing.
    void client
      .from('child_profiles')
      .select('nickname, theme')
      .maybeSingle()
      .then(({ data, error }) => {
        if (active) setResult(error ? 'error' : (data as { nickname: string; theme: string } | null));
      });
    return () => {
      active = false;
    };
  }, [client, device]);

  if (loading) return { state: 'loading' };
  if (!client || !device) return { state: 'demo' };
  if (result === undefined) return { state: 'loading' };
  if (result === 'error') return { state: 'offline' };
  if (!result) return { state: 'unlinked' };
  const theme = result.theme in themes ? (result.theme as ThemeId) : 'wild';
  return { state: 'linked', nickname: result.nickname, theme };
}
