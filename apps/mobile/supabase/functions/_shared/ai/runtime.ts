import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';

import { HttpError } from '../http.ts';
import type { Usage } from './chat.ts';
import type { AiProvider } from './providers.ts';

export interface RuntimeModel {
  provider: AiProvider;
  model_id: string;
  display_name: string;
  /** Whose key pays: the user's own, or the owner's when sharing is on. */
  key_source: 'own' | 'shared';
  api_key: string;
}

/**
 * The model and decrypted key for one user's request. The key stays inside the
 * function: never return or log it.
 */
export async function getUserRuntime(service: SupabaseClient, userId: string): Promise<RuntimeModel> {
  const { data, error } = await service.rpc('ai_service_user_runtime', { p_user: userId });
  if (error || !data) {
    console.error('Runtime lookup failed', error?.code);
    throw new HttpError(503, 'ai_unavailable', 'AI assistance is not set up yet. Please try again later.');
  }
  if (data.error === 'shared_limit') {
    throw new HttpError(
      429,
      'shared_limit',
      'You have used today’s shared AI requests. Add your own API key in AI Settings to continue.',
    );
  }
  if (data.error || !data.api_key) {
    throw new HttpError(409, 'no_key', 'Add your AI provider API key in AI Settings to use the assistant.');
  }
  return data as RuntimeModel;
}

/** The owner's shared key, or one user's own key when userId is given. */
export async function getProviderKey(
  service: SupabaseClient,
  provider: AiProvider,
  userId?: string,
): Promise<string | null> {
  const { data, error } = userId
    ? await service.rpc('ai_service_user_provider_key', { p_user: userId, p_provider: provider })
    : await service.rpc('ai_service_get_provider_key', { p_provider: provider });
  return !error && typeof data === 'string' && data ? data : null;
}

export async function logUsage(
  service: SupabaseClient,
  userId: string,
  model: RuntimeModel,
  feature: string,
  usage: Usage,
  ok: boolean,
): Promise<void> {
  const { error } = await service.rpc('ai_service_log_usage', {
    p_user: userId,
    p_provider: model.provider,
    p_model_id: model.model_id,
    p_feature: feature,
    p_key_source: model.key_source,
    p_input_tokens: usage.inputTokens,
    p_output_tokens: usage.outputTokens,
    p_ok: ok,
  });
  if (error) console.error('Usage was not recorded', error.code);
}
