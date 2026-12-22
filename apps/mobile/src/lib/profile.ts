import { Profile } from '@/types/database.types';

/**
 * Columns the app may read from `profiles`. `pin_hash` is deliberately
 * excluded: a bcrypt hash of a 5-digit PIN can be brute-forced offline in
 * minutes, so it must never reach the client (supabase/security_hardening.sql
 * also revokes the column from the `authenticated` role).
 */
export const PROFILE_COLUMNS =
  'id, email, full_name, avatar_url, currency, has_pin, pin_enabled, created_at, updated_at';

/** Normalise a profile row or RPC payload, dropping any secret fields. */
export function toSafeProfile(raw: unknown): Profile | null {
  if (typeof raw !== 'object' || raw === null || !('id' in raw)) {
    return null;
  }
  const row = raw as Partial<Profile> & { id: string };
  return {
    id: row.id,
    email: row.email ?? null,
    full_name: row.full_name ?? null,
    avatar_url: row.avatar_url ?? null,
    currency: row.currency ?? 'BDT',
    has_pin: Boolean(row.has_pin),
    pin_hash: null,
    pin_enabled: Boolean(row.pin_enabled),
    created_at: row.created_at ?? new Date().toISOString(),
    updated_at: row.updated_at ?? new Date().toISOString(),
  };
}
