import * as React from 'react';

/**
 * Pull-to-refresh state that only reflects a refresh the user started.
 *
 * Screens used to pass RTK Query's `isFetching` to `RefreshControl`, so the
 * spinner dropped down by itself after every save or delete (cache
 * invalidation refetches in the background) and could stick on iOS.
 */
export function usePullToRefresh(refresh: () => unknown | Promise<unknown>) {
  const [refreshing, setRefreshing] = React.useState(false);
  const refreshRef = React.useRef(refresh);

  React.useEffect(() => {
    refreshRef.current = refresh;
  }, [refresh]);

  const onRefresh = React.useCallback(async () => {
    setRefreshing(true);
    try {
      await refreshRef.current();
    } finally {
      setRefreshing(false);
    }
  }, []);

  return { refreshing, onRefresh };
}

/** Returns `value` after it has stopped changing for `delayMs`. */
export function useDebouncedValue<T>(value: T, delayMs = 300): T {
  const [debounced, setDebounced] = React.useState(value);
  React.useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs]);
  return debounced;
}

/** Bottom padding for scroll content so the floating AI button never covers the last row. */
export const FAB_SAFE_BOTTOM_PADDING = 112;
