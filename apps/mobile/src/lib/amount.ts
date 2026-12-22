/** numeric(12, 2) columns hold at most 9,999,999,999.99. */
export const MAX_AMOUNT = 9_999_999_999.99;

const AMOUNT_PATTERN = /^-?\d+(\.\d{1,2})?$/;

export type ParsedAmount = { ok: true; value: number } | { ok: false; error: string };

/**
 * Strictly parse a money amount typed by the user.
 *
 * `parseFloat` silently accepts input such as "12abc" or "1.2.3" (→ 12, 1.2)
 * and values that overflow the database column. This accepts only plain
 * numbers with up to two decimals, thousands separators removed.
 */
export function parseAmount(
  raw: string,
  { allowNegative = false, allowZero = false }: { allowNegative?: boolean; allowZero?: boolean } = {}
): ParsedAmount {
  const clean = raw.replace(/[,\s৳]/g, '').trim();

  if (!clean) {
    return { ok: false, error: 'Please enter an amount' };
  }
  if (!AMOUNT_PATTERN.test(clean)) {
    return { ok: false, error: 'Enter a valid number with at most 2 decimals' };
  }

  const value = Number(clean);
  if (!Number.isFinite(value)) {
    return { ok: false, error: 'Enter a valid number' };
  }
  if (!allowNegative && value < 0) {
    return { ok: false, error: 'Amount cannot be negative' };
  }
  if (!allowZero && value === 0) {
    return { ok: false, error: 'Amount must be greater than 0' };
  }
  if (Math.abs(value) > MAX_AMOUNT) {
    return { ok: false, error: 'Amount is too large' };
  }

  return { ok: true, value };
}
