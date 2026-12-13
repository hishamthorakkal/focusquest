import { useEffect, useState } from 'react';
import { useAuth } from '../auth/AuthProvider';
import { useSync } from '../sync/SyncProvider';
import { themes, type ThemeId } from '../../themes';

// What child mode is showing on this device:
//   demo      no backend, or no device session: the synthetic demo child
//   linked    a device session the server still accepts, for this child
//   unlinked  a device session the server no longer accepts (revoked, expired, child removed, never linked)
//   offline   the server could not be reached; child mode carries on from the device's own copy, with
//             the child's name and world if this device has seen them before
export type LinkedChild =
  | { state: 'demo' }
  | { state: 'loading' }
  | { state: 'linked'; nickname: string; theme: ThemeId }
  | { state: 'unlinked' }
  | { state: 'offline'; nickname?: string; theme?: ThemeId };

type Profile = { nickname: string; theme: string };
const themeOf = (theme: string): ThemeId => (theme in themes ? (theme as ThemeId) : 'wild');

export function useLinkedChild(): LinkedChild {
  const { client, device, loading } = useAuth();
  const { readCache, writeCache, refreshKey } = useSync();
  const [result, setResult] = useState<Profile | null | { offline: Profile | undefined } | undefined>(undefined);

  useEffect(() => {
    if (!client || !device) return;
    let active = true;
    void (async () => {
      // Row level security returns only the one child this device is linked to, or nothing.
      const { data, error } = await client
        .from('child_profiles')
        .select('nickname, theme')
        .maybeSingle()
        .then(
          (r) => r,
          () => ({ data: null, error: {} }),
        );
      if (error) {
        const saved = await readCache<Profile>('profile');
        if (active) setResult({ offline: saved });
        return;
      }
      if (data) void writeCache('profile', data);
      if (active) setResult(data as Profile | null);
    })();
    return () => {
      active = false;
    };
  }, [client, device, readCache, writeCache, refreshKey]);

  if (loading) return { state: 'loading' };
  if (!client || !device) return { state: 'demo' };
  if (result === undefined) return { state: 'loading' };
  if (result && 'offline' in result) {
    return result.offline ? { state: 'offline', nickname: result.offline.nickname, theme: themeOf(result.offline.theme) } : { state: 'offline' };
  }
  if (!result) return { state: 'unlinked' };
  return { state: 'linked', nickname: result.nickname, theme: themeOf(result.theme) };
}
