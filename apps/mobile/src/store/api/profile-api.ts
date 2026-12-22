import { getErrorMessage } from '@/lib/errors';
import { PROFILE_COLUMNS, toSafeProfile } from '@/lib/profile';
import { supabase } from '@/lib/supabase';
import { apiSlice } from '@/store/api/api-slice';
import { Profile } from '@/types/database.types';

/** Fields a user may change on their own profile. PIN state goes through RPCs only. */
export type ProfileUpdateInput = Partial<Pick<Profile, 'full_name' | 'avatar_url' | 'currency'>>;

export const profileApi = apiSlice.injectEndpoints({
  endpoints: (builder) => ({
    getProfile: builder.query<Profile, void>({
      queryFn: async () => {
        try {
          const {
            data: { user },
          } = await supabase.auth.getUser();
          if (!user) {
            return { error: { message: 'Not authenticated' } };
          }

          const { data, error } = await supabase
            .from('profiles')
            .select(PROFILE_COLUMNS)
            .eq('id', user.id)
            .maybeSingle();

          const existing = !error ? toSafeProfile(data) : null;
          if (existing) {
            return { data: existing };
          }

          // Missing or unreadable row: the security-definer RPC creates and
          // returns it (and seeds the user's default accounts/categories).
          const { data: rpcData, error: rpcError } = await supabase.rpc('ensure_user_profile');
          const ensured = !rpcError ? toSafeProfile(rpcData) : null;
          if (ensured) {
            return { data: ensured };
          }

          return {
            error: { message: error?.message ?? rpcError?.message ?? 'Profile not found' },
          };
        } catch (err: unknown) {
          return { error: { message: getErrorMessage(err, 'Failed to fetch or create profile') } };
        }
      },
      providesTags: ['Profile'],
    }),

    updateProfile: builder.mutation<Profile, ProfileUpdateInput>({
      queryFn: async (updates) => {
        try {
          const {
            data: { user },
          } = await supabase.auth.getUser();
          if (!user) {
            return { error: { message: 'Not authenticated' } };
          }

          // Whitelist: spreading arbitrary input allowed clients to write
          // `has_pin` / `pin_enabled` / `pin_hash` directly.
          const payload: ProfileUpdateInput & { updated_at: string } = {
            updated_at: new Date().toISOString(),
          };
          if (updates.full_name !== undefined) payload.full_name = updates.full_name?.trim() || null;
          if (updates.avatar_url !== undefined) payload.avatar_url = updates.avatar_url;
          if (updates.currency !== undefined) payload.currency = updates.currency;

          const { data, error } = await supabase
            .from('profiles')
            .update(payload)
            .eq('id', user.id)
            .select(PROFILE_COLUMNS)
            .single();

          if (error) {
            return { error: { message: error.message } };
          }
          const profile = toSafeProfile(data);
          return profile ? { data: profile } : { error: { message: 'Failed to update profile' } };
        } catch (err: unknown) {
          return { error: { message: getErrorMessage(err, 'Failed to update profile') } };
        }
      },
      invalidatesTags: ['Profile'],
    }),
  }),
});

export const { useGetProfileQuery, useUpdateProfileMutation } = profileApi;
