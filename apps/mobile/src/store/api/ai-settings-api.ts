import { FunctionsHttpError } from '@supabase/supabase-js';

import { getErrorMessage } from '@/lib/errors';
import { supabase } from '@/lib/supabase';
import { apiSlice } from '@/store/api/api-slice';
import {
  AiConnectionTestResult,
  AiModel,
  AiModelCreate,
  AiModelUpdate,
  AiProvider,
  AiProviderUpdate,
  AiSettings,
} from '@/types/ai';

const fail = (message: string) => ({ error: { message } });

/** Edge Function errors carry a JSON body `{ error: { message } }`. */
async function functionErrorMessage(error: unknown, fallback: string): Promise<string> {
  if (error instanceof FunctionsHttpError) {
    try {
      const body = (await error.context.json()) as { error?: { message?: string } };
      if (body?.error?.message) return body.error.message;
    } catch {
      // fall through
    }
  }
  return getErrorMessage(error, fallback);
}

export const aiSettingsApi = apiSlice.injectEndpoints({
  endpoints: (builder) => ({
    /** Whether the signed-in user may manage AI settings. False on databases without the migration. */
    getIsAppAdmin: builder.query<boolean, void>({
      queryFn: async () => {
        const { data, error } = await supabase.rpc('is_app_admin');
        return { data: !error && data === true };
      },
      providesTags: ['AiSettings'],
    }),

    getAiSettings: builder.query<AiSettings, void>({
      queryFn: async () => {
        const { data, error } = await supabase.rpc('ai_admin_get_settings');
        if (error) return fail(error.message);
        return { data: data as unknown as AiSettings };
      },
      providesTags: ['AiSettings'],
    }),

    updateAiProvider: builder.mutation<AiSettings, AiProviderUpdate>({
      queryFn: async ({ provider, apiKey, clearApiKey, enabled }) => {
        const { data, error } = await supabase.rpc('ai_admin_update_provider', {
          p_provider: provider,
          p_api_key: apiKey?.trim() || null,
          p_clear_api_key: Boolean(clearApiKey),
          p_enabled: enabled ?? null,
        });
        if (error) return fail(error.message);
        return { data: data as unknown as AiSettings };
      },
      invalidatesTags: ['AiSettings'],
    }),

    testAiProvider: builder.mutation<AiConnectionTestResult, AiProvider>({
      queryFn: async (provider) => {
        const { data, error } = await supabase.functions.invoke<AiConnectionTestResult>(
          'ai-settings',
          { body: { action: 'test', provider } }
        );
        if (error || !data) {
          return fail(await functionErrorMessage(error, 'Could not run the connection test.'));
        }
        return { data };
      },
      invalidatesTags: ['AiSettings'],
    }),

    createAiModel: builder.mutation<AiModel, AiModelCreate>({
      queryFn: async (input) => {
        const { data, error } = await supabase.rpc('ai_admin_create_model', {
          p_provider: input.provider,
          p_model_id: input.model_id.trim(),
          p_display_name: input.display_name.trim(),
          p_input_price: input.input_price_per_mtok,
          p_output_price: input.output_price_per_mtok,
          p_cached_input_price: input.cached_input_price_per_mtok ?? null,
          p_context_window: input.context_window ?? null,
          p_notes: input.notes ?? null,
          p_enabled: input.enabled ?? true,
        });
        if (error) return fail(error.message);
        return { data: data as unknown as AiModel };
      },
      invalidatesTags: ['AiSettings'],
    }),

    updateAiModel: builder.mutation<AiModel, { id: string; changes: AiModelUpdate }>({
      queryFn: async ({ id, changes }) => {
        const { data, error } = await supabase.rpc('ai_admin_update_model', {
          p_id: id,
          p_changes: changes,
        });
        if (error) return fail(error.message);
        return { data: data as unknown as AiModel };
      },
      invalidatesTags: ['AiSettings'],
    }),

    setDefaultAiModel: builder.mutation<AiSettings, { id: string; scope: 'global' | 'provider' }>({
      queryFn: async ({ id, scope }) => {
        const { data, error } = await supabase.rpc('ai_admin_set_default_model', {
          p_id: id,
          p_scope: scope,
        });
        if (error) return fail(error.message);
        return { data: data as unknown as AiSettings };
      },
      invalidatesTags: ['AiSettings'],
    }),

    deleteAiModel: builder.mutation<{ success: boolean }, string>({
      queryFn: async (id) => {
        const { error } = await supabase.rpc('ai_admin_delete_model', { p_id: id });
        if (error) return fail(error.message);
        return { data: { success: true } };
      },
      invalidatesTags: ['AiSettings'],
    }),
  }),
});

export const {
  useGetIsAppAdminQuery,
  useGetAiSettingsQuery,
  useUpdateAiProviderMutation,
  useTestAiProviderMutation,
  useCreateAiModelMutation,
  useUpdateAiModelMutation,
  useSetDefaultAiModelMutation,
  useDeleteAiModelMutation,
} = aiSettingsApi;
