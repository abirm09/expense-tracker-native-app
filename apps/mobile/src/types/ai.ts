/**
 * AI settings: each user's own keys and model, plus the catalog and optional
 * shared keys managed by the app owner (public.app_admins). API keys are
 * write-only: responses only say whether a key is configured and its last four
 * characters. Prices are USD per one million tokens, as decimal strings.
 * Mirrors supabase/ai_settings.sql and supabase/ai_user_keys_and_tools.sql.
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

/** `own` is the signed-in user's key; `shared` is the app owner's. */
export type AiKeyScope = 'own' | 'shared';

/** The signed-in user's keys, model choice and what the assistant will use. */
export interface AiUserSettings {
  providers: AiCredentialStatus[];
  /** Enabled models only. */
  models: AiModel[];
  /** Null follows the app default. */
  selected_model_id: string | null;
  /** The model and key the next request uses; null when there is no usable key. */
  active: { id: string; provider: AiProvider; display_name: string; key_source: AiKeyScope } | null;
  shared_key: { enabled: boolean; daily_requests: number };
  /** Requests paid with the user's own keys. */
  usage_30d: { requests: number; cost_usd: string };
}

export type AiActionStatus = 'pending' | 'saved' | 'discarded';

/** An entry the AI proposed or recorded (public.ai_actions). */
export interface AiAction {
  id: string;
  source: 'chat' | 'mcp';
  client_name: string | null;
  status: AiActionStatus;
  auto_saved: boolean;
  created_at: string;
  kind: 'expense' | 'income' | 'transfer' | 'debt';
  amount: number;
  title: string;
  date: string;
  notes: string | null;
  category_name: string | null;
  account_name: string | null;
  to_account_name: string | null;
  contact_name: string | null;
  debt_type: 'receivable' | 'payable' | 'receivable_payment' | 'payable_payment' | null;
}

export interface AiChatRequest {
  messages: { role: 'user' | 'assistant'; text: string }[];
  drafts: { id: string; status: AiActionStatus; summary: string }[];
}

export interface AiChatReply {
  text: string;
  actions: AiAction[];
  model: { display_name: string; key_source: AiKeyScope };
}

export type McpToolId =
  | 'list_accounts'
  | 'list_categories'
  | 'list_contacts'
  | 'get_summary'
  | 'search_transactions'
  | 'add_expense'
  | 'add_income'
  | 'transfer_money'
  | 'record_lend_borrow';

export interface McpToken {
  id: string;
  name: string;
  last4: string;
  created_at: string;
  expires_at: string;
  last_used_at: string | null;
  expired: boolean;
}

export interface McpSettings {
  tools: Record<McpToolId, boolean>;
  require_confirmation: boolean;
  /** Most money MCP apps may record per day without approval; null = no limit. */
  daily_limit: number | null;
  auto_saved_today: number;
  tokens: McpToken[];
  /** Entries waiting for approval, from MCP apps and from chats. */
  pending: AiAction[];
}

export interface McpSettingsUpdate {
  tools?: Partial<Record<McpToolId, boolean>>;
  require_confirmation?: boolean;
  daily_limit?: number | null;
}
