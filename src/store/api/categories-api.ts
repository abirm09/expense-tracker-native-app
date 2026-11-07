import { supabase } from '@/lib/supabase';
import { getCurrentUserId } from '@/lib/current-user';
import { apiSlice } from '@/store/api/api-slice';
import { Category, Database } from '@/types/database.types';

export type NewCategoryInput = Database['public']['Tables']['categories']['Insert'];
export type UpdateCategoryInput = Database['public']['Tables']['categories']['Update'] & { id: string };

export const categoriesApi = apiSlice.injectEndpoints({
  endpoints: (builder) => ({
    getCategories: builder.query<Category[], { type?: 'expense' | 'income' | 'both' } | void>({
      queryFn: async (params) => {
        try {
          const userId = await getCurrentUserId();
          if (!userId) {
            return { data: [] };
          }

          // Explicitly scope to the signed-in user (plus legacy global rows so
          // older databases keep working). The type filter is applied in JS so
          // we never stack two PostgREST `or` parameters.
          const { data, error } = await supabase
            .from('categories')
            .select('*')
            .or(`user_id.eq.${userId},user_id.is.null`)
            .order('name', { ascending: true });

          if (error) {
            return { error: { message: error.message } };
          }

          const categories = (data ?? []) as Category[];
          if (!params?.type || params.type === 'both') {
            return { data: categories };
          }

          return {
            data: categories.filter(
              (category) =>
                !category.type ||
                category.type === 'both' ||
                category.type === params.type
            ),
          };
        } catch (err: unknown) {
          const message = err instanceof Error ? err.message : 'Failed to fetch categories';
          return { error: { message } };
        }
      },
      providesTags: (result) =>
        result
          ? [
              ...result.map(({ id }) => ({ type: 'Category' as const, id })),
              { type: 'Category', id: 'LIST' },
            ]
          : [{ type: 'Category', id: 'LIST' }],
    }),

    addCategory: builder.mutation<Category, NewCategoryInput>({
      queryFn: async (newCategory) => {
        try {
          const { data: { session } } = await supabase.auth.getSession();
          const user = session?.user || (await supabase.auth.getUser()).data?.user;
          if (!user) {
            return { error: { message: 'User not authenticated' } };
          }

          const { data, error } = await supabase
            .from('categories')
            .insert({
              ...newCategory,
              user_id: user.id,
              is_default: false,
            } as Database['public']['Tables']['categories']['Insert'])
            .select('*')
            .single();

          if (error) {
            return { error: { message: error.message } };
          }
          return { data: data as Category };
        } catch (err: unknown) {
          const message = err instanceof Error ? err.message : 'Failed to add category';
          return { error: { message } };
        }
      },
      invalidatesTags: [
        { type: 'Category', id: 'LIST' },
        'Category',
        'Expense',
        'Budget',
      ],
    }),

    updateCategory: builder.mutation<Category, UpdateCategoryInput>({
      queryFn: async ({ id, ...updates }) => {
        try {
          const userId = await getCurrentUserId();
          if (!userId) {
            return { error: { message: 'User not authenticated' } };
          }

          const { data, error } = await supabase
            .from('categories')
            .update(updates as Database['public']['Tables']['categories']['Update'])
            .eq('id', id)
            .eq('user_id', userId)
            .select('*')
            .single();

          if (error) {
            return { error: { message: error.message } };
          }
          return { data: data as Category };
        } catch (err: unknown) {
          const message = err instanceof Error ? err.message : 'Failed to update category';
          return { error: { message } };
        }
      },
      invalidatesTags: (_result, _error, { id }) => [
        { type: 'Category', id },
        { type: 'Category', id: 'LIST' },
        'Category',
        'Expense',
        'Budget',
      ],
    }),

    deleteCategory: builder.mutation<{ success: boolean; id: string }, string>({
      queryFn: async (id) => {
        try {
          const userId = await getCurrentUserId();
          if (!userId) {
            return { error: { message: 'User not authenticated' } };
          }

          const { error } = await supabase
            .from('categories')
            .delete()
            .eq('id', id)
            .eq('user_id', userId);
          if (error) {
            return { error: { message: error.message } };
          }
          return { data: { success: true, id } };
        } catch (err: unknown) {
          const message = err instanceof Error ? err.message : 'Failed to delete category';
          return { error: { message } };
        }
      },
      invalidatesTags: (_result, _error, id) => [
        { type: 'Category', id },
        { type: 'Category', id: 'LIST' },
        'Category',
        'Expense',
        'Budget',
      ],
    }),

    getCategoryMonthlyUsage: builder.query<
      import('@/types/database.types').CategoryMonthlyUsage[],
      { month?: number; year?: number } | void
    >({
      queryFn: async (params) => {
        try {
          const userId = await getCurrentUserId();
          if (!userId) {
            return { data: [] };
          }

          const now = new Date();
          const targetMonth = params?.month ?? now.getMonth() + 1;
          const targetYear = params?.year ?? now.getFullYear();

          const { data, error } = await supabase.rpc('get_category_monthly_usage' as any, {
            target_month: targetMonth,
            target_year: targetYear,
          });

          if (error) {
            return { error: { message: error.message } };
          }
          return { data: (data ?? []) as import('@/types/database.types').CategoryMonthlyUsage[] };
        } catch (err: unknown) {
          const message = err instanceof Error ? err.message : 'Failed to fetch category usage';
          return { error: { message } };
        }
      },
      providesTags: ['Category', 'Expense', 'Budget'],
    }),
  }),
});

export const {
  useGetCategoriesQuery,
  useAddCategoryMutation,
  useUpdateCategoryMutation,
  useDeleteCategoryMutation,
  useGetCategoryMonthlyUsageQuery,
} = categoriesApi;

