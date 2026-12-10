import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  getRedirectResult,
  onAuthStateChanged,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  type User,
} from 'firebase/auth';
import { auth, googleAuthProvider } from '../firebase.ts';

interface AuthContextValue {
  user: User | null;
  authReady: boolean;
  signingIn: boolean;
  authError: string | null;
  clearAuthError: () => void;
  signInWithGoogle: () => Promise<void>;
  signOutUser: () => Promise<void>;
  registerBeforeSignOut: (fn: (() => Promise<void>) | null) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function isMobileBrowser(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(
    navigator.userAgent
  );
}

export function formatAuthErrorMessage(error: unknown): string {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code ?? '')
      : '';
  const host =
    typeof window !== 'undefined' && window.location?.hostname
      ? window.location.hostname
      : 'this site address';

  switch (code) {
    case 'auth/unauthorized-domain':
      return `The site address (${host}) is not an authorized domain for Google sign-in. Add it in Firebase Console under Authentication -> Settings -> Authorized domains.`;
    case 'auth/popup-closed-by-user':
    case 'auth/cancelled-popup-request':
      return 'Sign-in was canceled. Try again whenever you are ready.';
    case 'auth/popup-blocked':
      return 'The sign-in window was blocked by your browser. Allow pop-ups for this site or try again.';
    case 'auth/network-request-failed':
      return 'Unable to reach Google sign-in right now. Check your connection and try again.';
    case 'auth/user-disabled':
      return 'This Google account is currently disabled for this project.';
    case 'auth/operation-not-allowed':
      return 'Google sign-in is not enabled yet in Firebase Authentication.';
    default: {
      const msg =
        error instanceof Error && error.message
          ? error.message
          : 'Could not complete Google sign-in. Please try again.';
      return msg;
    }
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const beforeSignOutRef = useRef<(() => Promise<void>) | null>(null);

  useEffect(() => {
    let active = true;
    void getRedirectResult(auth).catch((err) => {
      if (!active) return;
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: unknown }).code ?? '')
          : '';
      if (code) {
        setAuthError(formatAuthErrorMessage(err));
      }
    });

    const unsubscribe = onAuthStateChanged(
      auth,
      (nextUser) => {
        if (!active) return;
        setUser(nextUser);
        setAuthReady(true);
        setSigningIn(false);
      },
      (err) => {
        if (!active) return;
        setAuthError(formatAuthErrorMessage(err));
        setAuthReady(true);
        setSigningIn(false);
      }
    );

    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  const signInWithGoogle = useCallback(async () => {
    setAuthError(null);
    setSigningIn(true);
    try {
      await signInWithPopup(auth, googleAuthProvider);
    } catch (error) {
      const code =
        typeof error === 'object' && error !== null && 'code' in error
          ? String((error as { code?: unknown }).code ?? '')
          : '';
      const shouldFallbackToRedirect =
        (code === 'auth/popup-blocked' ||
          code === 'auth/operation-not-supported-in-this-environment') &&
        isMobileBrowser();
      if (shouldFallbackToRedirect) {
        try {
          await signInWithRedirect(auth, googleAuthProvider);
          return;
        } catch (redirectError) {
          setAuthError(formatAuthErrorMessage(redirectError));
        }
      } else {
        setAuthError(formatAuthErrorMessage(error));
      }
    } finally {
      setSigningIn(false);
    }
  }, []);

  const registerBeforeSignOut = useCallback(
    (fn: (() => Promise<void>) | null) => {
      beforeSignOutRef.current = fn;
    },
    []
  );

  const signOutUser = useCallback(async () => {
    setAuthError(null);
    try {
      if (beforeSignOutRef.current) {
        await beforeSignOutRef.current();
      }
    } catch {
      // Proceed with sign-out even if flush hits offline state
    }
    await signOut(auth);
  }, []);

  const clearAuthError = useCallback(() => {
    setAuthError(null);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        authReady,
        signingIn,
        authError,
        clearAuthError,
        signInWithGoogle,
        signOutUser,
        registerBeforeSignOut,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
