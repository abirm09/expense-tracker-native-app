import { Platform } from 'react-native';

import { SecureStorage } from '@/lib/secure-storage';

/**
 * Brute-force protection for the 5-digit app PIN (100,000 combinations).
 *
 * The first FREE_ATTEMPTS mistakes are free; after that every further mistake
 * locks the keypad for an exponentially growing delay. After MAX_ATTEMPTS the
 * user must sign in again with their account password. The counter survives
 * app restarts. The database applies its own limit in verify_user_pin().
 */
export const FREE_ATTEMPTS = 5;
export const MAX_ATTEMPTS = 10;
const BASE_LOCK_MS = 30_000;
const MAX_LOCK_MS = 15 * 60_000;

const ATTEMPTS_PREFIX = 'user_app_pin_attempts_v1_';

/**
 * The plain PIN is cached only in the OS keychain / keystore (expo-secure-store).
 * On web that would mean localStorage, readable by any script on the origin,
 * so web always verifies against the server instead.
 */
export const CAN_CACHE_PIN_LOCALLY = Platform.OS !== 'web';

interface AttemptState {
  failures: number;
  lockedUntil: number;
}

const attemptsKey = (userId: string) => `${ATTEMPTS_PREFIX}${userId}`;

async function readAttempts(userId: string): Promise<AttemptState> {
  const raw = await SecureStorage.getItem(attemptsKey(userId));
  if (!raw) return { failures: 0, lockedUntil: 0 };
  try {
    const parsed = JSON.parse(raw) as Partial<AttemptState>;
    return {
      failures: Number(parsed.failures) || 0,
      lockedUntil: Number(parsed.lockedUntil) || 0,
    };
  } catch {
    return { failures: 0, lockedUntil: 0 };
  }
}

/** Milliseconds the keypad is still locked for, or 0. */
export async function getPinLockRemainingMs(userId: string): Promise<number> {
  const { lockedUntil } = await readAttempts(userId);
  return Math.max(0, lockedUntil - Date.now());
}

/** Record a wrong PIN. Returns the new failure count and any lock delay. */
export async function recordPinFailure(
  userId: string
): Promise<{ failures: number; lockMs: number }> {
  const current = await readAttempts(userId);
  const failures = current.failures + 1;
  const extra = failures - FREE_ATTEMPTS;
  const lockMs = extra > 0 ? Math.min(MAX_LOCK_MS, BASE_LOCK_MS * 2 ** (extra - 1)) : 0;
  await SecureStorage.setItem(
    attemptsKey(userId),
    JSON.stringify({ failures, lockedUntil: lockMs ? Date.now() + lockMs : 0 })
  );
  return { failures, lockMs };
}

export async function resetPinFailures(userId: string): Promise<void> {
  await SecureStorage.deleteItem(attemptsKey(userId));
}

export function formatLockDuration(ms: number): string {
  const seconds = Math.ceil(ms / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.ceil(seconds / 60);
  return `${minutes} min`;
}

/** Constant-time comparison so a local check does not leak matching prefixes. */
export function pinsEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}
