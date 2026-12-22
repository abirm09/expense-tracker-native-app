/**
 * Extract a human-readable message from anything a mutation can reject with.
 *
 * RTK Query's `.unwrap()` rejects with the plain `{ message }` or
 * `{ status, error }` object returned by a `queryFn`, never an `Error`
 * instance, so `err instanceof Error` alone always fell back to the generic
 * text and hid the real reason (e.g. "Insufficient permissions").
 */
export function getErrorMessage(err: unknown, fallback: string): string {
  if (typeof err === 'string' && err.trim()) {
    return err;
  }
  if (err instanceof Error && err.message) {
    return err.message;
  }
  if (typeof err === 'object' && err !== null) {
    const record = err as Record<string, unknown>;
    if (typeof record.message === 'string' && record.message.trim()) {
      return record.message;
    }
    if (typeof record.error === 'string' && record.error.trim()) {
      return record.error;
    }
    if (typeof record.data === 'object' && record.data !== null) {
      return getErrorMessage(record.data, fallback);
    }
  }
  return fallback;
}

/**
 * PostgREST reports a missing RPC as PGRST202 (schema cache) and Postgres as
 * 42883 (undefined function). Only then is it safe to fall back to the slower
 * client-side path; any other error is a real failure that must be shown.
 */
export function isMissingRpcError(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  if (error.code === 'PGRST202' || error.code === '42883') return true;
  const message = error.message?.toLowerCase() ?? '';
  return (
    message.includes('could not find the function') ||
    (message.includes('function') && message.includes('does not exist'))
  );
}

/** Shape returned by every `security definer` RPC in supabase/*.sql. */
export interface RpcResult {
  success?: boolean;
  error?: string;
  [key: string]: unknown;
}

/** Read `{ success, error }` from an RPC payload; `null` when it succeeded. */
export function getRpcFailure(data: unknown, fallback: string): string | null {
  if (typeof data !== 'object' || data === null) {
    return fallback;
  }
  const result = data as RpcResult;
  if (result.success === false) {
    return typeof result.error === 'string' && result.error ? result.error : fallback;
  }
  return null;
}
