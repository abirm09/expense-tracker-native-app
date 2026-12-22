import { supabase } from '@/lib/supabase';
import { fetchAllPages } from '@/lib/fetch-all';
import { getCurrentUserId } from '@/lib/current-user';
import { getLocalDateString } from '@/lib/date-utils';
import { getRpcFailure, isMissingRpcError } from '@/lib/errors';
import { apiSlice } from './api-slice';
import { Account, AdjustmentRequest, Database, ExpenseWithCategory, TransferRequest } from '@/types/database.types';

export interface CreateAccountDto {
  name: string;
  type: 'cash' | 'bank' | 'mobile_wallet' | 'other';
  account_number?: string | null;
  opening_balance?: number;
  is_default?: boolean;
  notes?: string | null;
  color?: string | null;
}

export interface UpdateAccountDto {
  id: string;
  name?: string;
  type?: 'cash' | 'bank' | 'mobile_wallet' | 'other';
  account_number?: string | null;
  opening_balance?: number;
  is_default?: boolean;
  notes?: string | null;
  color?: string | null;
}

export interface GetCashbookParams {
  account_id?: string | null;
  entry_type?: 'debit' | 'credit' | 'transfer_out' | 'transfer_in' | 'adjustment' | 'all' | null;
  search?: string;
  limit?: number;
}

export const accountsApi = apiSlice.injectEndpoints({
  endpoints: (builder) => ({
    getAccounts: builder.query<Account[], void>({
      queryFn: async () => {
        try {
          const userId = await getCurrentUserId();
          if (!userId) {
            return { data: [] };
          }

          // Do not filter on `is_archived` in PostgREST: older databases created
          // before multi-user support may not have that column yet, which made
          // every account query fail. Filtering client-side keeps the app
          // working while the SQL repair migration adds the column.
          const { data, error } = await supabase
            .from('accounts')
            .select('*')
            .eq('user_id', userId)
            .order('is_default', { ascending: false })
            .order('name', { ascending: true });

          if (error) {
            return { error: { status: 'CUSTOM_ERROR', error: error.message } };
          }

          const accounts = (data as Account[]) || [];
          return { data: accounts.filter((account) => !account.is_archived) };
        } catch (err: unknown) {
          const message = err instanceof Error ? err.message : 'Failed to fetch accounts';
          return { error: { status: 'CUSTOM_ERROR', error: message } };
        }
      },
      providesTags: (result) =>
        result
          ? [
              ...result.map(({ id }) => ({ type: 'Account' as const, id })),
              { type: 'Account', id: 'LIST' },
            ]
          : [{ type: 'Account', id: 'LIST' }],
    }),

    getAccount: builder.query<Account, string>({
      queryFn: async (id) => {
        try {
          const userId = await getCurrentUserId();
          if (!userId) {
            return { error: { status: 'CUSTOM_ERROR', error: 'User not authenticated' } };
          }

          const { data, error } = await supabase
            .from('accounts')
            .select('*')
            .eq('id', id)
            .eq('user_id', userId)
            .single();

          if (error) {
            return { error: { status: 'CUSTOM_ERROR', error: error.message } };
          }

          return { data: data as Account };
        } catch (err: unknown) {
          const message = err instanceof Error ? err.message : 'Failed to fetch account';
          return { error: { status: 'CUSTOM_ERROR', error: message } };
        }
      },
      providesTags: (_result, _error, id) => [{ type: 'Account', id }],
    }),

    createAccount: builder.mutation<Account, CreateAccountDto>({
      queryFn: async (accountData) => {
        try {
          const {
            data: { user },
          } = await supabase.auth.getUser();

          if (!user) {
            return { error: { status: 'CUSTOM_ERROR', error: 'User not authenticated' } };
          }

          // If set as default, unset other accounts first
          if (accountData.is_default) {
            await supabase
              .from('accounts')
              .update({ is_default: false })
              .eq('user_id', user.id);
          }

          const { data, error } = await supabase
            .from('accounts')
            .insert({
              user_id: user.id,
              name: accountData.name.trim(),
              type: accountData.type,
              account_number: accountData.account_number?.trim() || null,
              opening_balance: accountData.opening_balance ?? 0.0,
              current_balance: accountData.opening_balance ?? 0.0,
              is_default: !!accountData.is_default,
              notes: accountData.notes?.trim() || null,
              color: accountData.color || '#10b981',
            })
            .select()
            .single();

          if (error) {
            return { error: { status: 'CUSTOM_ERROR', error: error.message } };
          }

          return { data: data as Account };
        } catch (err: unknown) {
          const message = err instanceof Error ? err.message : 'Failed to create account';
          return { error: { status: 'CUSTOM_ERROR', error: message } };
        }
      },
      invalidatesTags: [{ type: 'Account', id: 'LIST' }, 'Stats'],
    }),

    updateAccount: builder.mutation<Account, UpdateAccountDto>({
      queryFn: async ({ id, ...accountData }) => {
        try {
          const {
            data: { user },
          } = await supabase.auth.getUser();

          if (!user) {
            return { error: { status: 'CUSTOM_ERROR', error: 'User not authenticated' } };
          }

          if (accountData.is_default) {
            await supabase
              .from('accounts')
              .update({ is_default: false })
              .eq('user_id', user.id);
          }

          const updatePayload: Database['public']['Tables']['accounts']['Update'] = {
            updated_at: new Date().toISOString(),
          };

          if (accountData.name !== undefined) updatePayload.name = accountData.name.trim();
          if (accountData.type !== undefined) updatePayload.type = accountData.type;
          if (accountData.account_number !== undefined)
            updatePayload.account_number = accountData.account_number?.trim() || null;
          if (accountData.opening_balance !== undefined)
            updatePayload.opening_balance = accountData.opening_balance;
          if (accountData.is_default !== undefined)
            updatePayload.is_default = accountData.is_default;
          if (accountData.notes !== undefined)
            updatePayload.notes = accountData.notes?.trim() || null;
          if (accountData.color !== undefined) updatePayload.color = accountData.color;

          const { data, error } = await supabase
            .from('accounts')
            .update(updatePayload)
            .eq('id', id)
            .eq('user_id', user.id)
            .select()
            .single();

          if (error) {
            return { error: { status: 'CUSTOM_ERROR', error: error.message } };
          }

          // Trigger server recalculation of balance if opening_balance changed
          if (accountData.opening_balance !== undefined) {
            await supabase.rpc('recalculate_account_balance', { target_account_id: id });
          }

          return { data: data as Account };
        } catch (err: unknown) {
          const message = err instanceof Error ? err.message : 'Failed to update account';
          return { error: { status: 'CUSTOM_ERROR', error: message } };
        }
      },
      invalidatesTags: (_result, _error, { id }) => [
        { type: 'Account', id },
        { type: 'Account', id: 'LIST' },
        'Stats',
      ],
    }),

    deleteAccount: builder.mutation<{ success: boolean; id: string }, string>({
      queryFn: async (id) => {
        try {
          const userId = await getCurrentUserId();
          if (!userId) {
            return { error: { status: 'CUSTOM_ERROR', error: 'User not authenticated' } };
          }

          const { error } = await supabase
            .from('accounts')
            .delete()
            .eq('id', id)
            .eq('user_id', userId);

          if (error) {
            return { error: { status: 'CUSTOM_ERROR', error: error.message } };
          }

          return { data: { success: true, id } };
        } catch (err: unknown) {
          const message = err instanceof Error ? err.message : 'Failed to delete account';
          return { error: { status: 'CUSTOM_ERROR', error: message } };
        }
      },
      invalidatesTags: [
        { type: 'Account', id: 'LIST' },
        'Expense',
        'Stats',
        'Cashbook',
        'Debt',
        'Contact',
      ],
    }),

    transferBetweenAccounts: builder.mutation<
      { success: boolean; transfer_group_id: string },
      TransferRequest
    >({
      queryFn: async ({ from_account_id, to_account_id, amount, notes, transfer_date }) => {
        try {
          const absAmount = Math.abs(amount);
          const tDate = transfer_date || getLocalDateString();
          const cleanNotes = notes?.trim() || null;

          if (!Number.isFinite(absAmount) || absAmount <= 0) {
            return {
              error: { status: 'CUSTOM_ERROR', error: 'Transfer amount must be greater than zero' },
            };
          }

          if (from_account_id === to_account_id) {
            return {
              error: {
                status: 'CUSTOM_ERROR',
                error: 'Source and destination accounts must be different',
              },
            };
          }

          // Try RPC first
          const { data, error } = await supabase.rpc('transfer_between_accounts', {
            from_account_id,
            to_account_id,
            amount: absAmount,
            notes: cleanNotes,
            transfer_date: tDate,
          });

          if (!error) {
            // The RPC reports validation failures (foreign account, same
            // account, bad amount) as `{ success: false }`, not as an error.
            const failure = getRpcFailure(data, 'Transfer failed');
            if (failure) {
              return { error: { status: 'CUSTOM_ERROR', error: failure } };
            }
            return { data: data as { success: boolean; transfer_group_id: string } };
          }

          // Only an older database without the RPC may use the client-side
          // path; any other error (network, permission) is a real failure.
          if (!isMissingRpcError(error)) {
            return { error: { status: 'CUSTOM_ERROR', error: error.message } };
          }

          // Resilient Fallback: perform direct double-entry inserts if RPC is unavailable
          const {
            data: { user },
          } = await supabase.auth.getUser();

          if (!user) {
            return {
              error: {
                status: 'CUSTOM_ERROR',
                error: error?.message || 'User not authenticated',
              },
            };
          }

          // Fetch account names for descriptive titles
          const [fromAccRes, toAccRes] = await Promise.all([
            supabase
              .from('accounts')
              .select('name')
              .eq('id', from_account_id)
              .eq('user_id', user.id)
              .single(),
            supabase
              .from('accounts')
              .select('name')
              .eq('id', to_account_id)
              .eq('user_id', user.id)
              .single(),
          ]);

          if (!fromAccRes.data || !toAccRes.data) {
            return {
              error: { status: 'CUSTOM_ERROR', error: 'Account not found or access denied' },
            };
          }

          const fromName = fromAccRes.data.name;
          const toName = toAccRes.data.name;
          const groupId =
            typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
              ? crypto.randomUUID()
              : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
                  const r = (Math.random() * 16) | 0;
                  const v = c === 'x' ? r : (r & 0x3) | 0x8;
                  return v.toString(16);
                });

          // 1. Insert Transfer Out (Outflow Debit from Source Account)
          const { error: outErr } = await supabase.from('expenses').insert({
            user_id: user.id,
            account_id: from_account_id,
            to_account_id: to_account_id,
            transfer_group_id: groupId,
            title: `Transfer to ${toName}`,
            amount: absAmount,
            type: 'transfer',
            entry_type: 'transfer_out',
            date: tDate,
            notes: cleanNotes,
            currency: 'BDT',
          });

          if (outErr) {
            return { error: { status: 'CUSTOM_ERROR', error: outErr.message } };
          }

          // 2. Insert Transfer In (Inflow Credit to Destination Account)
          const { error: inErr } = await supabase.from('expenses').insert({
            user_id: user.id,
            account_id: to_account_id,
            to_account_id: from_account_id,
            transfer_group_id: groupId,
            title: `Transfer from ${fromName}`,
            amount: absAmount,
            type: 'transfer',
            entry_type: 'transfer_in',
            date: tDate,
            notes: cleanNotes,
            currency: 'BDT',
          });

          if (inErr) {
            // Never leave a one-legged transfer behind: remove the outflow.
            await supabase
              .from('expenses')
              .delete()
              .eq('transfer_group_id', groupId)
              .eq('user_id', user.id);
            return { error: { status: 'CUSTOM_ERROR', error: inErr.message } };
          }

          // Trigger server recalculation of both accounts
          await Promise.allSettled([
            supabase.rpc('recalculate_account_balance', { target_account_id: from_account_id }),
            supabase.rpc('recalculate_account_balance', { target_account_id: to_account_id }),
          ]);

          return { data: { success: true, transfer_group_id: groupId } };
        } catch (err: unknown) {
          const message = err instanceof Error ? err.message : 'Transfer failed';
          return { error: { status: 'CUSTOM_ERROR', error: message } };
        }
      },
      invalidatesTags: [
        { type: 'Account', id: 'LIST' },
        { type: 'Expense', id: 'LIST' },
        'Stats',
        'Cashbook',
      ],
    }),

    adjustAccountBalance: builder.mutation<
      { success: boolean; id: string },
      AdjustmentRequest
    >({
      queryFn: async ({ account_id, amount, direction, title, notes, adjustment_date }) => {
        try {
          const absAmount = Math.abs(Number(amount));
          if (!Number.isFinite(absAmount) || absAmount <= 0) {
            return {
              error: { status: 'CUSTOM_ERROR', error: 'Adjustment amount must be greater than zero' },
            };
          }

          const { data, error } = await supabase.rpc('adjust_account_balance', {
            target_account_id: account_id,
            amount: absAmount,
            direction,
            title: title?.trim() || 'Balance Adjustment',
            notes: notes?.trim() || null,
            adjustment_date: adjustment_date || getLocalDateString(),
          });

          if (error) {
            return { error: { status: 'CUSTOM_ERROR', error: error.message } };
          }

          const failure = getRpcFailure(data, 'Adjustment failed');
          if (failure) {
            return { error: { status: 'CUSTOM_ERROR', error: failure } };
          }

          return { data: data as { success: boolean; id: string } };
        } catch (err: unknown) {
          const message = err instanceof Error ? err.message : 'Adjustment failed';
          return { error: { status: 'CUSTOM_ERROR', error: message } };
        }
      },
      invalidatesTags: [
        { type: 'Account', id: 'LIST' },
        { type: 'Expense', id: 'LIST' },
        'Stats',
        'Cashbook',
      ],
    }),

    getCashbookEntries: builder.query<ExpenseWithCategory[], GetCashbookParams | void>({
      queryFn: async (params) => {
        try {
          const userId = await getCurrentUserId();
          if (!userId) {
            return { data: [] };
          }

          const applyEntryTypeFilter = (query: any): any => {
            if (params?.entry_type && params.entry_type !== 'all') {
              if (params.entry_type === 'credit') {
                // Include income credits and transfer-in credits
                return query.in('entry_type', ['credit', 'transfer_in']);
              }
              if (params.entry_type === 'debit') {
                // Include expense debits and transfer-out debits
                return query.in('entry_type', ['debit', 'transfer_out']);
              }
              return query.eq('entry_type', params.entry_type);
            }
            return query;
          };

          const buildCashbookQuery = () => {
            let query = supabase
              .from('expenses')
              .select(`
                *,
                categories (*),
                accounts:account_id (*),
                to_accounts:to_account_id (*),
                contacts:contact_id (*)
              `)
              .eq('user_id', userId)
              .order('date', { ascending: false })
              .order('created_at', { ascending: false })
              .order('id');

            if (params?.account_id && params.account_id !== 'all') {
              query = query.eq('account_id', params.account_id);
            }

            query = applyEntryTypeFilter(query);

            if (params?.search) {
              query = query.ilike('title', `%${params.search}%`);
            }

            return query;
          };

          const buildFallbackCashbookQuery = () => {
            let query = supabase
              .from('expenses')
              .select('*, categories (*)')
              .eq('user_id', userId)
              .order('date', { ascending: false })
              .order('created_at', { ascending: false })
              .order('id');

            if (params?.account_id && params.account_id !== 'all') {
              query = query.eq('account_id', params.account_id);
            }
            query = applyEntryTypeFilter(query);
            if (params?.search) {
              query = query.ilike('title', `%${params.search}%`);
            }

            return query;
          };

          const runQuery = async (
            build: () => any
          ): Promise<{ data: unknown[] | null; error: string | null }> => {
            if (params?.limit) {
              const res = await build().limit(params.limit);
              return { data: res.data, error: res.error?.message ?? null };
            }
            const res = await fetchAllPages((from, to) => build().range(from, to));
            return { data: res.data, error: res.error };
          };

          const primary = await runQuery(buildCashbookQuery);
          if (!primary.error && primary.data) {
            return { data: primary.data as unknown as ExpenseWithCategory[] };
          }

          // Resilient fallback: If embedded relationships fail due to schema cache, fetch basic expenses with categories
          const fallback = await runQuery(buildFallbackCashbookQuery);
          if (!fallback.error && fallback.data) {
            return { data: fallback.data as unknown as ExpenseWithCategory[] };
          }

          return {
            error: {
              status: 'CUSTOM_ERROR',
              error: primary.error ?? 'Failed to fetch cashbook entries',
            },
          };
        } catch (err: unknown) {
          const message = err instanceof Error ? err.message : 'Failed to fetch cashbook entries';
          return { error: { status: 'CUSTOM_ERROR', error: message } };
        }
      },
      providesTags: [{ type: 'Cashbook', id: 'LIST' }, { type: 'Expense', id: 'LIST' }],
    }),
  }),
});

export const {
  useGetAccountsQuery,
  useGetAccountQuery,
  useCreateAccountMutation,
  useUpdateAccountMutation,
  useDeleteAccountMutation,
  useTransferBetweenAccountsMutation,
  useAdjustAccountBalanceMutation,
  useGetCashbookEntriesQuery,
} = accountsApi;
