import { supabase } from '@/lib/supabase';
import { readFunctionError } from '@/store/api/ai-settings-api';
import { apiSlice } from '@/store/api/api-slice';
import type {
  AiAction,
  AiChatReply,
  AiChatRequest,
  McpSettings,
  McpSettingsUpdate,
} from '@/types/ai';
import type { Json } from '@/types/database.types';

const fail = (message: string) => ({ error: { message } });

const deviceTimezone = () => Intl.DateTimeFormat().resolvedOptions().timeZone ?? null;

/** The in-app assistant, entries it proposes, and access for MCP apps. */
export const aiAssistantApi = apiSlice.injectEndpoints({
  endpoints: (builder) => ({
    sendAiChat: builder.mutation<AiChatReply, AiChatRequest>({
      queryFn: async (request) => {
        const { data, error } = await supabase.functions.invoke<AiChatReply>('ai-chat', {
          body: { ...request, timezone: deviceTimezone() },
        });
        if (error || !data) {
          return { error: await readFunctionError(error, 'Could not reach the assistant.') };
        }
        return { data };
      },
      invalidatesTags: ['Mcp'],
    }),

    /** Saves or discards an entry. Returns its final state, also when it was already handled. */
    resolveAiAction: builder.mutation<AiAction, { id: string; approve: boolean }>({
      queryFn: async ({ id, approve }) => {
        const { data, error } = await supabase.rpc('ai_user_resolve_action', {
          p_id: id,
          p_approve: approve,
        });
        if (error) return fail(error.message);
        return { data: data as unknown as AiAction };
      },
      invalidatesTags: (result) =>
        result?.status === 'saved'
          ? [
              'Mcp',
              { type: 'Expense', id: 'LIST' },
              { type: 'Account', id: 'LIST' },
              'Stats',
              'Budget',
              'Cashbook',
              'Debt',
              'Contact',
            ]
          : ['Mcp'],
    }),

    getMcpSettings: builder.query<McpSettings, void>({
      queryFn: async () => {
        const { data, error } = await supabase.rpc('ai_user_get_mcp');
        if (error) return fail(error.message);
        return { data: data as unknown as McpSettings };
      },
      providesTags: ['Mcp'],
    }),

    updateMcpSettings: builder.mutation<McpSettings, McpSettingsUpdate>({
      queryFn: async (changes) => {
        const { data, error } = await supabase.rpc('ai_user_update_mcp', {
          p_changes: changes as Json,
        });
        if (error) return fail(error.message);
        return { data: data as unknown as McpSettings };
      },
      // Switches move at once and go back if saving fails.
      onQueryStarted: async ({ tools, ...changes }, { dispatch, queryFulfilled }) => {
        const patch = dispatch(
          aiAssistantApi.util.updateQueryData('getMcpSettings', undefined, (draft) => {
            Object.assign(draft, changes);
            Object.assign(draft.tools, tools);
          })
        );
        try {
          await queryFulfilled;
        } catch {
          patch.undo();
        }
      },
      invalidatesTags: ['Mcp'],
    }),

    /** The full token is only ever returned here. */
    createMcpToken: builder.mutation<{ token: string }, string>({
      queryFn: async (name) => {
        const { data, error } = await supabase.rpc('ai_user_create_mcp_token', {
          p_name: name,
          p_timezone: deviceTimezone(),
        });
        if (error) return fail(error.message);
        return { data: data as unknown as { token: string } };
      },
      invalidatesTags: ['Mcp'],
    }),

    revokeMcpToken: builder.mutation<null, string>({
      queryFn: async (id) => {
        const { error } = await supabase.rpc('ai_user_revoke_mcp_token', { p_id: id });
        if (error) return fail(error.message);
        return { data: null };
      },
      invalidatesTags: ['Mcp'],
    }),
  }),
});

export const {
  useSendAiChatMutation,
  useResolveAiActionMutation,
  useGetMcpSettingsQuery,
  useUpdateMcpSettingsMutation,
  useCreateMcpTokenMutation,
  useRevokeMcpTokenMutation,
} = aiAssistantApi;
