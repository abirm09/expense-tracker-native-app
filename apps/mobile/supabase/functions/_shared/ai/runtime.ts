import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';

import { HttpError } from '../http.ts';
import {
  type AiProvider,
  type AiTextRequest,
  type AiTextResult,
  AiUnavailableError,
  completeText,
} from './providers.ts';

export interface RuntimeModel {
  provider: AiProvider;
  model_id: string;
  display_name: string;
  api_key: string;
}

const notSetUp = () =>
  new HttpError(503, 'ai_unavailable', 'AI assistance is not set up yet. Please try again later.');

/**
 * The app default model (or a provider's default) with its decrypted key.
 * The key stays inside the function: never return or log it.
 */
export async function getRuntimeModel(
  service: SupabaseClient,
  provider?: AiProvider,
): Promise<RuntimeModel> {
  const { data, error } = await service.rpc('ai_service_runtime_config', {
    p_provider: provider ?? null,
  });
  if (error || !data || typeof data !== 'object' || !('api_key' in data)) {
    throw notSetUp();
  }
  return data as RuntimeModel;
}

export async function getProviderKey(
  service: SupabaseClient,
  provider: AiProvider,
): Promise<string | null> {
  const { data, error } = await service.rpc('ai_service_get_provider_key', { p_provider: provider });
  return !error && typeof data === 'string' && data ? data : null;
}

/**
 * Completes text with the default model and records the usage against the
 * user, so cost per user and future rate limits can be read from
 * ai_usage_events.
 */
export async function completeForUser(
  service: SupabaseClient,
  userId: string,
  feature: string,
  input: AiTextRequest,
): Promise<AiTextResult & { model: Omit<RuntimeModel, 'api_key'> }> {
  const { api_key, ...model } = await getRuntimeModel(service);
  try {
    const result = await completeText(model.provider, model.model_id, api_key, input);
    await service.rpc('ai_service_record_usage', {
      p_user_id: userId,
      p_provider: model.provider,
      p_model_id: model.model_id,
      p_feature: feature,
      p_input_tokens: result.inputTokens,
      p_output_tokens: result.outputTokens,
      p_ok: true,
    });
    return { ...result, model };
  } catch (error) {
    await service.rpc('ai_service_record_usage', {
      p_user_id: userId,
      p_provider: model.provider,
      p_model_id: model.model_id,
      p_feature: feature,
      p_input_tokens: 0,
      p_output_tokens: 0,
      p_ok: false,
    });
    if (error instanceof AiUnavailableError) {
      throw new HttpError(503, 'ai_unavailable', error.message);
    }
    throw error;
  }
}
