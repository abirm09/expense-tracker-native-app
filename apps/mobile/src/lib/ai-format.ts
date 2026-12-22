import { AiCredentialStatus, AiModel, AiProvider } from '@/types/ai';

export const PROVIDER_COLOR: Record<AiProvider, string> = {
  ANTHROPIC: '#d97706',
  OPENAI: '#10b981',
  GEMINI: '#3b82f6',
};

/** `2` becomes `$2.00`, `0.075` stays `$0.075`. Prices arrive as exact strings. */
export function formatUsd(value: string | number): string {
  const text = String(value);
  const decimals = text.includes('.') ? (text.split('.')[1]?.length ?? 0) : 0;
  return `$${Number(value).toFixed(Math.min(4, Math.max(2, decimals)))}`;
}

export function formatContext(tokens: number | null): string {
  if (tokens === null) return 'n/a';
  if (tokens >= 1_000_000) return `${+(tokens / 1_000_000).toFixed(1)}M`;
  if (tokens >= 1_000) return `${Math.round(tokens / 1_000)}K`;
  return String(tokens);
}

/** Cost in USD for a token volume. A display estimate, never stored. */
export function estimateCost(
  model: Pick<AiModel, 'input_price_per_mtok' | 'output_price_per_mtok'>,
  inputTokens: number,
  outputTokens: number
): number {
  return (
    (inputTokens / 1_000_000) * Number(model.input_price_per_mtok) +
    (outputTokens / 1_000_000) * Number(model.output_price_per_mtok)
  );
}

export function formatEstimate(value: number): string {
  if (value === 0) return '$0.00';
  if (value < 0.01) return '<$0.01';
  return `$${value.toFixed(2)}`;
}

export type StatusTone = 'neutral' | 'danger' | 'success' | 'info';

export function credentialBadge(entry: AiCredentialStatus): { tone: StatusTone; label: string } {
  if (!entry.configured) return { tone: 'neutral', label: 'No key' };
  if (!entry.readable) return { tone: 'danger', label: 'Key unreadable' };
  if (!entry.enabled) return { tone: 'neutral', label: 'Turned off' };
  if (entry.last_test_ok === false) return { tone: 'danger', label: 'Key rejected' };
  if (entry.last_test_ok === true) return { tone: 'success', label: 'Verified' };
  return { tone: 'info', label: 'Key saved' };
}

export const TONE_STYLE: Record<StatusTone, { bg: string; fg: string }> = {
  neutral: { bg: 'rgba(100,116,139,0.12)', fg: '#64748b' },
  danger: { bg: 'rgba(239,68,68,0.12)', fg: '#ef4444' },
  success: { bg: 'rgba(16,185,129,0.12)', fg: '#059669' },
  info: { bg: 'rgba(59,130,246,0.12)', fg: '#3b82f6' },
};

export function formatTestedAt(iso: string | null): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleString(undefined, {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}
