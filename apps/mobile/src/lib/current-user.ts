import { supabase } from './supabase';

/**
 * Resolve the signed-in user's id.
 *
 * `getSession()` reads the locally persisted session (fast, no network) and is
 * the correct primitive for scoping every query in a multi-user app. If the
 * session has not been hydrated yet we fall back to `getUser()`, which also
 * validates the token with the auth server.
 */
export async function getCurrentUserId(): Promise<string | null> {
  try {
    const {
      data: { session },
    } = await supabase.auth.getSession();

    if (session?.user?.id) {
      return session.user.id;
    }

    const {
      data: { user },
    } = await supabase.auth.getUser();

    return user?.id ?? null;
  } catch {
    return null;
  }
}
