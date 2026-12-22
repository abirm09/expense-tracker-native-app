import { EmailOtpType, Session, User } from '@supabase/supabase-js';
import * as Linking from 'expo-linking';
import * as React from 'react';
import { AppState, AppStateStatus } from 'react-native';

import {
  getAuthRedirectUri,
  isAuthCallbackUrl,
  parseAuthCallbackUrl,
} from '@/lib/auth-redirect';
import {
  CAN_CACHE_PIN_LOCALLY,
  formatLockDuration,
  getPinLockRemainingMs,
  MAX_ATTEMPTS,
  pinsEqual,
  recordPinFailure,
  resetPinFailures,
} from '@/lib/pin-lock';
import { PROFILE_COLUMNS, toSafeProfile } from '@/lib/profile';
import { SecureStorage } from '@/lib/secure-storage';
import { supabase } from '@/lib/supabase';
import { store } from '@/store';
import { apiSlice } from '@/store/api/api-slice';
import { clearAuthSession, setAuthSession } from '@/store/slices/auth-slice';
import { resetAiAssistant } from '@/store/slices/ai-assistant-slice';
import { closeSidebar, resetFilters } from '@/store/slices/ui-slice';
import { Profile } from '@/types/database.types';

// Every account gets its own PIN so switching users on the same device cannot
// unlock another person's vault. The old single-user keys are removed on switch.
const PIN_STORAGE_PREFIX = 'user_app_pin_v2_';
const PIN_ENABLED_PREFIX = 'user_app_pin_enabled_v2_';
const LEGACY_PIN_STORAGE_KEY = 'user_app_pin_v1';
const LEGACY_PIN_ENABLED_KEY = 'user_app_pin_enabled_v1';

// Set while a password-recovery email has been requested but the user has not
// finished choosing a new password yet.
const PASSWORD_RECOVERY_PENDING_KEY = 'auth_password_recovery_pending';

const getPinStorageKey = (userId: string) => `${PIN_STORAGE_PREFIX}${userId}`;
const getPinEnabledKey = (userId: string) => `${PIN_ENABLED_PREFIX}${userId}`;

interface AuthContextType {
  user: User | null;
  session: Session | null;
  profile: Profile | null;
  isLoading: boolean;
  isPinChecking: boolean;
  isAuthenticating: boolean;
  isLocked: boolean;
  hasPin: boolean;
  isPasswordRecovery: boolean;
  signInWithEmail: (email: string, password: string) => Promise<{ error: Error | null }>;
  signUpWithEmail: (
    email: string,
    password: string,
    fullName: string
  ) => Promise<{ error: Error | null; requiresEmailConfirmation?: boolean }>;
  resendConfirmationEmail: (email: string) => Promise<{ error: Error | null }>;
  requestPasswordReset: (email: string) => Promise<{ error: Error | null }>;
  completePasswordReset: (newPassword: string) => Promise<{ error: Error | null }>;
  cancelPasswordRecovery: () => Promise<void>;
  signOut: () => Promise<void>;
  setAppPin: (pin: string) => Promise<{ success: boolean; error?: string }>;
  verifyAppPin: (pin: string) => Promise<PinCheckResult>;
  unlockApp: (pin: string) => Promise<PinCheckResult>;
  lockApp: () => void;
  disableAppPin: (currentPin: string) => Promise<{ success: boolean; error?: string }>;
  refreshProfile: () => Promise<void>;
}

export interface PinCheckResult {
  success: boolean;
  error?: string;
}

/** Run auth-event work outside supabase-js's internal lock (see below). */
const defer = (task: () => Promise<void>) => {
  setTimeout(() => {
    void task();
  }, 0);
};

const AuthContext = React.createContext<AuthContextType | undefined>(undefined);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = React.useState<User | null>(null);
  const [session, setSession] = React.useState<Session | null>(null);
  const [profile, setProfile] = React.useState<Profile | null>(null);
  const [isLoading, setIsLoading] = React.useState(true);
  const [isPinChecking, setIsPinChecking] = React.useState(false);
  const [isAuthenticating, setIsAuthenticating] = React.useState(false);
  const [isLocked, setIsLocked] = React.useState(false);
  const [hasPin, setHasPin] = React.useState(false);
  const [isPasswordRecovery, setIsPasswordRecovery] = React.useState(false);
  const lastUserIdRef = React.useRef<string | null>(null);
  const handledAuthUrlRef = React.useRef<string | null>(null);
  // User whose profile/PIN state is currently loaded. Supabase re-emits
  // SIGNED_IN for the same user (e.g. when a web tab regains focus); that must
  // not reload the profile and re-lock an app the user just unlocked.
  const loadedUserIdRef = React.useRef<string | null>(null);
  const profileLoadRef = React.useRef<{ userId: string; promise: Promise<void> } | null>(null);

  // Wipe every in-memory cache that could contain the previous account's data.
  // Per-user PIN keys are intentionally kept so each user can unlock their own
  // vault after signing back in; only the legacy global PIN is destroyed.
  const clearPrivateCaches = React.useCallback(async () => {
    loadedUserIdRef.current = null;
    profileLoadRef.current = null;
    store.dispatch(apiSlice.util.resetApiState());
    store.dispatch(clearAuthSession());
    store.dispatch(closeSidebar());
    store.dispatch(resetFilters());
    store.dispatch(resetAiAssistant());
    await SecureStorage.deleteItem(LEGACY_PIN_STORAGE_KEY);
    await SecureStorage.deleteItem(LEGACY_PIN_ENABLED_KEY);
  }, []);

  /**
   * Complete a Supabase auth redirect coming from a confirmation / recovery
   * email. Supports all link shapes GoTrue can produce:
   *  - PKCE:           ?code=...
   *  - custom template: ?token_hash=...&type=signup|recovery
   *  - implicit:       #access_token=...&refresh_token=...
   */
  const handleAuthCallback = React.useCallback(async (url: string) => {
    if (!url || !isAuthCallbackUrl(url)) {
      return;
    }
    if (handledAuthUrlRef.current === url) {
      return;
    }
    handledAuthUrlRef.current = url;

    const parsed = parseAuthCallbackUrl(url);

    if (parsed.error) {
      console.warn(
        'Auth redirect error:',
        parsed.errorDescription || parsed.error
      );
      return;
    }

    const isRecoveryLink =
      parsed.type === 'recovery';
    if (isRecoveryLink) {
      setIsPasswordRecovery(true);
      await SecureStorage.setItem(PASSWORD_RECOVERY_PENDING_KEY, 'true');
    }

    try {
      if (parsed.code) {
        const { error } = await supabase.auth.exchangeCodeForSession(parsed.code);
        if (error) {
          console.warn('Auth code exchange failed:', error.message);
          return;
        }
      } else if (parsed.tokenHash && parsed.type) {
        const { error } = await supabase.auth.verifyOtp({
          token_hash: parsed.tokenHash,
          type: parsed.type as EmailOtpType,
        });
        if (error) {
          console.warn('Auth token verification failed:', error.message);
          return;
        }
      } else if (parsed.accessToken) {
        // The client uses the PKCE flow, so a legitimate email never carries
        // raw tokens. Accepting them would let any crafted
        // `expensetracker://auth/callback#access_token=…` link silently sign the
        // device into someone else's account (login CSRF).
        console.warn('Ignoring auth redirect with raw tokens (PKCE flow expected).');
        return;
      }

      // PKCE recovery links may not carry `type`, so also honour the flag we
      // persisted when the reset email was requested.
      if (!isRecoveryLink) {
        const pendingRecovery = await SecureStorage.getItem(
          PASSWORD_RECOVERY_PENDING_KEY
        );
        if (pendingRecovery === 'true') {
          setIsPasswordRecovery(true);
        }
      }
    } catch (err) {
      console.warn('Auth redirect handling failed:', err);
    }
  }, []);

  // Listen for auth redirects both when the app is already running and when it
  // is cold-started by tapping a confirmation / recovery link.
  React.useEffect(() => {
    let isActive = true;

    Linking.getInitialURL()
      .then((url) => {
        if (isActive && url) {
          void handleAuthCallback(url);
        }
      })
      .catch(() => {
        // Ignore — no initial URL is normal on a cold manual launch.
      });

    const subscription = Linking.addEventListener('url', ({ url }) => {
      void handleAuthCallback(url);
    });

    return () => {
      isActive = false;
      subscription.remove();
    };
  }, [handleAuthCallback]);

  // Decide whether this user has a PIN and whether the app starts locked.
  const applyPinState = React.useCallback(
    async (profileData: Profile, userId: string, shouldLockIfPin: boolean) => {
      const serverHasPin = Boolean(profileData.has_pin && profileData.pin_enabled);
      const localPin = CAN_CACHE_PIN_LOCALLY
        ? await SecureStorage.getItem(getPinStorageKey(userId))
        : null;
      const pinActive = serverHasPin || Boolean(localPin);
      setHasPin(pinActive);
      if (!pinActive) {
        setIsLocked(false);
      } else if (shouldLockIfPin) {
        setIsLocked(true);
      }
    },
    []
  );

  // Load the profile from Supabase and apply PIN security.
  const fetchProfile = React.useCallback(
    async (userId: string, shouldLockIfPin: boolean) => {
      try {
        if (!CAN_CACHE_PIN_LOCALLY) {
          // Older web builds stored the PIN in plain localStorage; remove it.
          await SecureStorage.deleteItem(getPinStorageKey(userId));
          await SecureStorage.deleteItem(getPinEnabledKey(userId));
        }

        const { data, error } = await supabase
          .from('profiles')
          .select(PROFILE_COLUMNS)
          .eq('id', userId)
          .maybeSingle();

        let profileData = !error ? toSafeProfile(data) : null;

        if (!profileData) {
          if (error) {
            console.warn('Profile read failed, trying ensure_user_profile:', error.message);
          }
          // Missing row (or unreadable table): the security-definer RPC creates
          // it and seeds the user's default accounts and categories.
          const { data: rpcData, error: rpcError } = await supabase.rpc('ensure_user_profile');
          profileData = !rpcError ? toSafeProfile(rpcData) : null;
          if (rpcError) {
            console.warn('ensure_user_profile failed:', rpcError.message);
          }
        }

        if (!profileData) {
          // Last resort so the app stays usable: an in-memory profile built
          // from the auth session. PIN state then comes from the local cache.
          const { data: userData } = await supabase.auth.getUser();
          const userEmail = userData.user?.email ?? '';
          profileData = toSafeProfile({
            id: userId,
            email: userEmail,
            full_name:
              (userData.user?.user_metadata?.full_name as string) ||
              userEmail.split('@')[0] ||
              'User',
            has_pin: false,
            pin_enabled: false,
          })!;
        }

        setProfile(profileData);
        await applyPinState(profileData, userId, shouldLockIfPin);
        loadedUserIdRef.current = userId;
      } catch (e) {
        console.warn('Profile loading error:', e);
      }
    },
    [applyPinState]
  );

  // De-duplicate concurrent loads for the same user (sign-in resolves while
  // the SIGNED_IN event handler is already loading the same profile).
  const loadProfile = React.useCallback(
    (userId: string, shouldLockIfPin = true) => {
      const inFlight = profileLoadRef.current;
      if (inFlight && inFlight.userId === userId) {
        return inFlight.promise;
      }
      const promise = fetchProfile(userId, shouldLockIfPin).finally(() => {
        if (profileLoadRef.current?.promise === promise) {
          profileLoadRef.current = null;
        }
      });
      profileLoadRef.current = { userId, promise };
      return promise;
    },
    [fetchProfile]
  );

  // Initialize auth state
  React.useEffect(() => {
    let isMounted = true;

    async function initSession() {
      try {
        const { data: { session } } = await supabase.auth.getSession();
        if (!isMounted) return;

        setSession(session);
        setUser(session?.user ?? null);

        if (session?.user) {
          if (lastUserIdRef.current && lastUserIdRef.current !== session.user.id) {
            await clearPrivateCaches();
          }
          lastUserIdRef.current = session.user.id;
          setIsPinChecking(true);
          await loadProfile(session.user.id, true);
        } else {
          lastUserIdRef.current = null;
          setProfile(null);
          setHasPin(false);
          setIsLocked(false);
        }
      } catch (err) {
        console.warn('Init auth session error:', err);
      } finally {
        if (isMounted) {
          setIsPinChecking(false);
          setIsLoading(false);
        }
      }
    }

    initSession();

    // supabase-js runs this callback while holding its auth lock. Awaiting
    // another Supabase call inside it (loadProfile does) can deadlock the
    // client, leaving "Checking PIN Security" on screen forever, so all async
    // work is deferred to the next tick.
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, newSession) => {
      if (!isMounted) return;
      defer(() => handleAuthEvent(event, newSession));
    });

    const handleAuthEvent = async (
      event: Parameters<Parameters<typeof supabase.auth.onAuthStateChange>[0]>[0],
      newSession: Session | null
    ) => {
      if (!isMounted) return;

      if (event === 'SIGNED_OUT') {
        lastUserIdRef.current = null;
        await clearPrivateCaches();
        await SecureStorage.deleteItem(PASSWORD_RECOVERY_PENDING_KEY);
        setSession(null);
        setUser(null);
        setProfile(null);
        setHasPin(false);
        setIsLocked(false);
        setIsPinChecking(false);
        setIsPasswordRecovery(false);
        setIsLoading(false);
        return;
      }

      if (event === 'TOKEN_REFRESHED' || event === 'USER_UPDATED') {
        setSession(newSession);
        setUser(newSession?.user ?? null);
        return;
      }

      if (event === 'PASSWORD_RECOVERY') {
        setIsPasswordRecovery(true);
        setSession(newSession);
        setUser(newSession?.user ?? null);

        if (newSession?.user) {
          lastUserIdRef.current = newSession.user.id;
          setIsPinChecking(true);
          await loadProfile(newSession.user.id, true);
          if (isMounted) {
            setIsPinChecking(false);
          }
        }
        if (isMounted) {
          setIsLoading(false);
        }
        return;
      }

      if (event === 'SIGNED_IN') {
        const nextUser = newSession?.user ?? null;

        // Same user, already loaded: only refresh the session. Re-running the
        // profile load here re-locked the app every time a web tab regained
        // focus or a sign-in completed twice.
        if (nextUser && loadedUserIdRef.current === nextUser.id) {
          setSession(newSession);
          setUser(nextUser);
          setIsLoading(false);
          return;
        }

        // Account switch: clear previous user's cached profile, expenses,
        // accounts, categories, budgets and contacts before loading the new one.
        if (nextUser && lastUserIdRef.current && lastUserIdRef.current !== nextUser.id) {
          await clearPrivateCaches();
          setProfile(null);
          setHasPin(false);
          setIsLocked(false);
        }
        if (nextUser) {
          lastUserIdRef.current = nextUser.id;
        }

        setSession(newSession);
        setUser(nextUser);
        if (nextUser) {
          setIsPinChecking(true);
          await loadProfile(nextUser.id, true);
          if (isMounted) {
            setIsPinChecking(false);
          }
        }
        if (isMounted) {
          setIsLoading(false);
        }
      }
    };

    return () => {
      isMounted = false;
      subscription.unsubscribe();
    };
  }, [loadProfile, clearPrivateCaches]);

  // Sync auth state to Redux
  React.useEffect(() => {
    store.dispatch(
      setAuthSession({
        userId: user?.id ?? null,
        email: user?.email ?? null,
        profile,
        hasPin,
        isLocked,
        isPinChecking,
      })
    );
  }, [user, profile, hasPin, isLocked, isPinChecking]);

  // Listen to AppState to auto-lock when moving to background
  React.useEffect(() => {
    const handleAppStateChange = (nextAppState: AppStateStatus) => {
      if (nextAppState === 'background') {
        if (hasPin) {
          setIsLocked(true);
        }
      }
    };

    const sub = AppState.addEventListener('change', handleAppStateChange);
    return () => sub.remove();
  }, [hasPin]);

  // 1. First Password: Login with Email & Password
  const signInWithEmail = async (email: string, password: string) => {
    try {
      setIsAuthenticating(true);
      const { data, error } = await supabase.auth.signInWithPassword({
        email,
        password,
      });

      if (error) {
        setIsAuthenticating(false);
        return { error };
      }

      if (data.user) {
        // Account switch on the same device must never reuse the previous
        // user's cached profile or API data.
        if (lastUserIdRef.current && lastUserIdRef.current !== data.user.id) {
          await clearPrivateCaches();
          setProfile(null);
          setHasPin(false);
          setIsLocked(false);
        }
        lastUserIdRef.current = data.user.id;

        // Main account authentication passed!
        setUser(data.user);
        setSession(data.session);
        setIsPinChecking(true);
        setIsAuthenticating(false);
        await loadProfile(data.user.id, true);
        setIsPinChecking(false);
      } else {
        setIsAuthenticating(false);
      }

      return { error: null };
    } catch (err: any) {
      setIsAuthenticating(false);
      setIsPinChecking(false);
      return { error: err instanceof Error ? err : new Error(String(err)) };
    }
  };

  // Register with Email & Password
  const signUpWithEmail = async (email: string, password: string, fullName: string) => {
    try {
      setIsAuthenticating(true);
      const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: {
          data: {
            full_name: fullName,
          },
          // Where the confirmation email should send the user back to. This
          // URL must be allow-listed in Supabase → Auth → URL Configuration.
          emailRedirectTo: getAuthRedirectUri(),
        },
      });

      if (error) {
        setIsAuthenticating(false);
        return { error };
      }

      // Supabase returns a user with an empty identities array when the email
      // is already registered. Treat that as a normal sign-up conflict instead
      // of silently signing the visitor into an existing account.
      if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
        setIsAuthenticating(false);
        return {
          error: new Error(
            'An account with this email already exists. Please sign in instead.'
          ),
        };
      }

      // Email confirmation enabled: account created, but there is no session
      // yet. Do not mark the visitor as signed in until they confirm + log in.
      if (data.user && !data.session) {
        setIsAuthenticating(false);
        return { error: null, requiresEmailConfirmation: true };
      }

      if (data.user && data.session) {
        lastUserIdRef.current = data.user.id;
        setUser(data.user);
        setSession(data.session);
        setIsPinChecking(true);
        setIsAuthenticating(false);
        await loadProfile(data.user.id, true);
        setIsPinChecking(false);
      } else {
        setIsAuthenticating(false);
      }

      return { error: null };
    } catch (err: any) {
      setIsAuthenticating(false);
      setIsPinChecking(false);
      return { error: err instanceof Error ? err : new Error(String(err)) };
    }
  };

  // Resend the signup confirmation email (expired or never delivered).
  const resendConfirmationEmail = async (email: string) => {
    try {
      const { error } = await supabase.auth.resend({
        type: 'signup',
        email: email.trim(),
        options: { emailRedirectTo: getAuthRedirectUri() },
      });
      return { error: error ?? null };
    } catch (err) {
      return { error: err instanceof Error ? err : new Error(String(err)) };
    }
  };

  // Send a password recovery email. The link returns to the app, where the
  // user chooses a new password; passwords are never sent by email.
  const requestPasswordReset = async (email: string) => {
    const redirectTo = getAuthRedirectUri();

    // Print the exact URL during development. If the email still points to the
    // Supabase Site URL instead of this value, the redirect is not allow-listed
    // (or the email template uses {{ .SiteURL }} instead of .ConfirmationURL).
    if (__DEV__) {
      console.log('[auth] password reset redirectTo:', redirectTo);
    }

    try {
      const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
        redirectTo,
      });
      if (!error) {
        await SecureStorage.setItem(PASSWORD_RECOVERY_PENDING_KEY, 'true');
      }
      return { error: error ?? null };
    } catch (err) {
      return { error: err instanceof Error ? err : new Error(String(err)) };
    }
  };

  // Save the new password after the recovery deep link has signed the user in.
  const completePasswordReset = async (newPassword: string) => {
    if (newPassword.length < 8 || !/[A-Za-z]/.test(newPassword) || !/[0-9]/.test(newPassword)) {
      return { error: new Error('Password must be at least 8 characters and include a letter and a number.') };
    }

    try {
      const { error } = await supabase.auth.updateUser({ password: newPassword });
      if (error) {
        return { error };
      }

      await SecureStorage.deleteItem(PASSWORD_RECOVERY_PENDING_KEY);
      setIsPasswordRecovery(false);
      return { error: null };
    } catch (err) {
      return { error: err instanceof Error ? err : new Error(String(err)) };
    }
  };

  // Logout
  const signOut = async () => {
    setIsLoading(true);
    try {
      await supabase.auth.signOut();
    } finally {
      lastUserIdRef.current = null;
      await clearPrivateCaches();
      setUser(null);
      setSession(null);
      setProfile(null);
      setIsLocked(false);
      setHasPin(false);
      setIsPinChecking(false);
      setIsPasswordRecovery(false);
      setIsLoading(false);
    }
  };

  // Abandon a password reset and return to the sign-in screen.
  const cancelPasswordRecovery = async () => {
    await SecureStorage.deleteItem(PASSWORD_RECOVERY_PENDING_KEY);
    setIsPasswordRecovery(false);
    await signOut();
  };

  // 2. Second Password: 5-digit PIN Management

  // Set or update the 5-digit PIN. The server is the source of truth; the
  // keychain copy is only an offline cache and is written after the server
  // accepted the PIN (it used to be written first and kept even on failure).
  const setAppPin = async (pin: string) => {
    if (!/^[0-9]{5}$/.test(pin)) {
      return { success: false, error: 'PIN must be exactly 5 digits.' };
    }

    if (!user) {
      return { success: false, error: 'You must be signed in to set a PIN.' };
    }

    const { data, error } = await supabase.rpc('set_user_pin', { pin_input: pin });
    if (error) {
      if (!CAN_CACHE_PIN_LOCALLY) {
        return { success: false, error: 'Could not reach the server to save your PIN. Try again.' };
      }
      // Native offline: keep the PIN on this device; it syncs when set again.
      console.warn('Backend PIN sync warning:', error.message);
    } else if (data && typeof data === 'object' && 'success' in data && !data.success) {
      return { success: false, error: (data as { error?: string }).error || 'Failed to set PIN.' };
    }

    if (CAN_CACHE_PIN_LOCALLY) {
      await SecureStorage.setItem(getPinStorageKey(user.id), pin);
      await SecureStorage.setItem(getPinEnabledKey(user.id), 'true');
    }
    await resetPinFailures(user.id);

    setHasPin(true);
    setIsLocked(false);
    setProfile((prev) => (prev ? { ...prev, has_pin: true, pin_enabled: true } : prev));
    return { success: true };
  };

  // Verify a PIN with brute-force protection. The server check is preferred
  // (it has its own attempt limit and reflects PIN changes made on other
  // devices); the keychain copy is used only when the server is unreachable.
  const verifyAppPin = async (pin: string): Promise<PinCheckResult> => {
    if (!user) {
      return { success: false, error: 'You are not signed in.' };
    }

    const remaining = await getPinLockRemainingMs(user.id);
    if (remaining > 0) {
      return {
        success: false,
        error: `Too many wrong attempts. Try again in ${formatLockDuration(remaining)}.`,
      };
    }

    let matched: boolean | null = null;
    let serverMessage: string | undefined;

    const { data, error } = await supabase.rpc('verify_user_pin', { pin_input: pin });
    if (!error && data && typeof data === 'object' && 'success' in data) {
      const result = data as { success: boolean; error?: string; locked_until?: string };
      if (result.success) {
        matched = true;
      } else if (result.locked_until) {
        return {
          success: false,
          error: result.error || 'Too many wrong attempts. Please wait and try again.',
        };
      } else if (result.error && /no active pin/i.test(result.error)) {
        matched = null; // PIN only exists on this device (set while offline).
      } else {
        matched = false;
        serverMessage = result.error;
      }
    }

    if (matched === null) {
      const localPin = CAN_CACHE_PIN_LOCALLY
        ? await SecureStorage.getItem(getPinStorageKey(user.id))
        : null;
      if (!localPin) {
        return {
          success: false,
          error: 'Could not verify your PIN. Check your connection and try again.',
        };
      }
      matched = pinsEqual(localPin, pin);
    }

    if (matched) {
      await resetPinFailures(user.id);
      if (CAN_CACHE_PIN_LOCALLY) {
        await SecureStorage.setItem(getPinStorageKey(user.id), pin);
        await SecureStorage.setItem(getPinEnabledKey(user.id), 'true');
      }
      return { success: true };
    }

    const { failures, lockMs } = await recordPinFailure(user.id);
    if (failures >= MAX_ATTEMPTS) {
      await resetPinFailures(user.id);
      await signOut();
      return {
        success: false,
        error: 'Too many wrong attempts. Please sign in with your account password.',
      };
    }
    if (lockMs > 0) {
      return {
        success: false,
        error: `Incorrect PIN. Locked for ${formatLockDuration(lockMs)} (${MAX_ATTEMPTS - failures} attempts left before sign-out).`,
      };
    }
    return { success: false, error: serverMessage || 'Incorrect PIN. Please try again.' };
  };

  // Unlock app with 5-digit PIN
  const unlockApp = async (pin: string): Promise<PinCheckResult> => {
    const result = await verifyAppPin(pin);
    if (result.success) {
      setIsLocked(false);
    }
    return result;
  };

  // Lock app manually
  const lockApp = () => {
    if (hasPin) {
      setIsLocked(true);
    }
  };

  // Disable/Remove 5-digit PIN. The server copy must be removed too, or the
  // next sign-in would lock the app again with the "removed" PIN.
  const disableAppPin = async (currentPin: string) => {
    const check = await verifyAppPin(currentPin);
    if (!check.success) {
      return { success: false, error: check.error || 'Current PIN is incorrect.' };
    }

    if (user) {
      const { data, error } = await supabase.rpc('disable_user_pin', { current_pin: currentPin });
      const serverRejected =
        !error && data && typeof data === 'object' && 'success' in data && !data.success;
      const serverHasPin = Boolean(profile?.has_pin && profile?.pin_enabled);
      if (serverRejected && serverHasPin) {
        return {
          success: false,
          error: (data as { error?: string }).error || 'Could not remove the PIN.',
        };
      }
      if (error && serverHasPin) {
        return { success: false, error: 'Could not reach the server to remove your PIN.' };
      }

      await SecureStorage.deleteItem(getPinStorageKey(user.id));
      await SecureStorage.deleteItem(getPinEnabledKey(user.id));
      await resetPinFailures(user.id);
    }

    setHasPin(false);
    setIsLocked(false);
    setProfile((prev) => (prev ? { ...prev, has_pin: false, pin_enabled: false } : prev));
    return { success: true };
  };

  const refreshProfile = async () => {
    if (user) {
      await loadProfile(user.id, false);
    }
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        session,
        profile,
        isLoading,
        isPinChecking,
        isAuthenticating,
        isLocked,
        hasPin,
        isPasswordRecovery,
        signInWithEmail,
        signUpWithEmail,
        resendConfirmationEmail,
        requestPasswordReset,
        completePasswordReset,
        cancelPasswordRecovery,
        signOut,
        setAppPin,
        verifyAppPin,
        unlockApp,
        lockApp,
        disableAppPin,
        refreshProfile,
      }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = React.useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
