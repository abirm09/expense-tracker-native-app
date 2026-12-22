/**
 * AI settings, managed by the app owner (public.app_admins). API keys are
 * write-only: responses only say whether a key is configured and its last four
 * characters. Prices are USD per one million tokens, as decimal strings.
 * Mirrors supabase/ai_settings.sql.
 */

export const AI_PROVIDERS = ['ANTHROPIC', 'OPENAI', 'GEMINI'] as const;
export type AiProvider = (typeof AI_PROVIDERS)[number];

export const AI_PROVIDER_LABELS: Record<AiProvider, string> = {
  ANTHROPIC: 'Anthropic (Claude)',
  OPENAI: 'OpenAI',
  GEMINI: 'Google Gemini',
};

/** Loose shape checks that catch a key pasted into the wrong provider. */
export const AI_API_KEY_PATTERNS: Record<AiProvider, { pattern: RegExp; message: string; placeholder: string }> = {
  ANTHROPIC: {
    pattern: /^sk-ant-[A-Za-z0-9_-]{20,}$/,
    message: 'Enter an Anthropic API key (sk-ant-…)',
    placeholder: 'sk-ant-…',
  },
  OPENAI: {
    pattern: /^sk-[A-Za-z0-9_-]{20,}$/,
    message: 'Enter an OpenAI API key (sk-…)',
    placeholder: 'sk-…',
  },
  GEMINI: {
    pattern: /^[A-Za-z0-9._-]{20,}$/,
    message: 'Enter a Google Gemini API key',
    placeholder: 'AIza…',
  },
};

export interface AiCredentialStatus {
  provider: AiProvider;
  configured: boolean;
  /** Last four characters so the owner can recognise the stored key. */
  last4: string | null;
  enabled: boolean;
  /** False when the stored key can no longer be decrypted from Vault. */
  readable: boolean;
  /** Configured, readable and enabled: the app can call this provider. */
  usable: boolean;
  last_tested_at: string | null;
  last_test_ok: boolean | null;
}

export interface AiModel {
  id: string;
  provider: AiProvider;
  model_id: string;
  display_name: string;
  is_custom: boolean;
  enabled: boolean;
  is_default: boolean;
  is_provider_default: boolean;
  currency: string;
  input_price_per_mtok: string;
  output_price_per_mtok: string;
  cached_input_price_per_mtok: string | null;
  context_window: number | null;
  notes: string | null;
  updated_at: string;
}

export interface AiSettings {
  providers: AiCredentialStatus[];
  models: AiModel[];
  summary: {
    providers_connected: number;
    models_enabled: number;
    models_total: number;
    /** The app default model is enabled and its provider is usable. */
    default_ready: boolean;
  };
}

export interface AiProviderUpdate {
  provider: AiProvider;
  apiKey?: string;
  clearApiKey?: boolean;
  enabled?: boolean;
}

export interface AiModelCreate {
  provider: AiProvider;
  model_id: string;
  display_name: string;
  input_price_per_mtok: string;
  output_price_per_mtok: string;
  cached_input_price_per_mtok?: string | null;
  context_window?: number | null;
  notes?: string | null;
  enabled?: boolean;
}

/** Provider and model ID identify a model and cannot be changed. */
export type AiModelUpdate = Partial<Omit<AiModelCreate, 'provider' | 'model_id'>>;

export interface AiConnectionTestResult {
  provider: AiProvider;
  ok: boolean;
  message: string;
  tested_at: string;
}

/** Non-negative decimal with at most 4 decimal places (no floats, no exponents). */
export const AI_PRICE_PATTERN = /^(0|[1-9]\d{0,7})(\.\d{1,4})?$/;
export const AI_MODEL_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,119}$/;
