import { createClient, type SupabaseClient, type User } from 'npm:@supabase/supabase-js@2';

import { HttpError } from './http.ts';

function env(name: string): string {
  const value = Deno.env.get(name);
  if (!value) throw new Error(`Missing environment variable ${name}`);
  return value;
}

/**
 * Service-role client: bypasses RLS. Use it only for the ai_service_* RPCs and
 * never pass user input to it without checking the caller first.
 */
export function serviceClient(): SupabaseClient {
  return createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export interface Caller {
  user: User;
  /** Acts as the caller: RLS and the admin checks inside RPCs apply. */
  client: SupabaseClient;
}

/** Resolves the signed-in user from the request's bearer token. */
export async function requireCaller(req: Request): Promise<Caller> {
  const authorization = req.headers.get('Authorization') ?? '';
  const token = authorization.replace(/^Bearer\s+/i, '');
  if (!token) {
    throw new HttpError(401, 'unauthorized', 'Please sign in again.');
  }

  const client = createClient(env('SUPABASE_URL'), env('SUPABASE_ANON_KEY'), {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data, error } = await client.auth.getUser(token);
  if (error || !data.user) {
    throw new HttpError(401, 'unauthorized', 'Please sign in again.');
  }
  return { user: data.user, client };
}

/** Throws 403 unless the caller is listed in public.app_admins. */
export async function requireAdmin(caller: Caller): Promise<void> {
  const { data, error } = await caller.client.rpc('is_app_admin');
  if (error || data !== true) {
    throw new HttpError(403, 'forbidden', 'Only the app owner can manage AI settings.');
  }
}
