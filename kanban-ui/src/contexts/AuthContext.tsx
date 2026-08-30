import { createContext, useContext, useState, useEffect, useCallback, useRef, type ReactNode } from 'react';
import { api, getAccessToken, getRefreshToken, setTokens, clearTokens } from '../api';
import type { User, AuthTokens } from '../types';

interface AuthContextType {
  user: User | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  setupRequired: boolean;
  sessionExpired: boolean;
  login: (email: string, password: string, rememberMe?: boolean) => Promise<void>;
  logout: () => Promise<void>;
  setup: (email: string, password: string) => Promise<void>;
  refreshUser: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [setupRequired, setSetupRequired] = useState(false);
  const [sessionExpired, setSessionExpired] = useState(false);
  const refreshTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const refreshing = useRef(false);

  const refreshUser = useCallback(async () => {
    try {
      const { user } = await api.getMe();
      setUser(user);
      setSessionExpired(false);
    } catch {
      // A 401 after the auto-refresh attempt means the session is truly
      // gone. Only flip the "expired" flag when we still have a refresh
      // token to fall back on; otherwise the user simply isn't logged in.
      if (getRefreshToken()) {
        setSessionExpired(true);
      }
      setUser(null);
      clearTokens();
    }
  }, []);

  // Refresh the access token proactively before it expires, so the
  // user is never hit with a mid-action 401. The API reports how long
  // the access token lives; we refresh at 75% of that window.
  const scheduleTokenRefresh = useCallback((tokens: AuthTokens) => {
    if (refreshTimer.current) {
      clearTimeout(refreshTimer.current);
    }
    const expiresIn = tokens.accessTokenExpiresIn ?? 60 * 60;
    const delayMs = Math.max(30_000, expiresIn * 1000 * 0.75);
    refreshTimer.current = setTimeout(async () => {
      if (refreshing.current) return;
      if (!getRefreshToken()) return;
      refreshing.current = true;
      try {
        const newTokens = await api.refreshTokens();
        if (newTokens) {
          scheduleTokenRefresh(newTokens);
          // Make sure the user object is still valid with the new token
          await refreshUser();
        } else {
          // Refresh token was rejected: session is over
          setUser(null);
          setSessionExpired(true);
        }
      } finally {
        refreshing.current = false;
      }
    }, delayMs);
  }, [refreshUser]);

  useEffect(() => {
    return () => {
      if (refreshTimer.current) {
        clearTimeout(refreshTimer.current);
      }
    };
  }, []);

  useEffect(() => {
    async function initialize() {
      try {
        const { setupRequired: needsSetup } = await api.checkStatus();
        setSetupRequired(needsSetup);

        if (!needsSetup && getAccessToken()) {
          await refreshUser();
        }
      } catch {
        setUser(null);
      } finally {
        setIsLoading(false);
      }
    }

    initialize();
  }, [refreshUser]);

  const login = useCallback(async (email: string, password: string, rememberMe = false) => {
    const { user, tokens } = await api.login(email, password, rememberMe);
    setUser(user);
    setSetupRequired(false);
    setSessionExpired(false);
    setTokens(tokens);
    scheduleTokenRefresh(tokens);
  }, [scheduleTokenRefresh]);

  const logout = useCallback(async () => {
    // api.logout() clears local tokens immediately and fires the
    // server-side revocation in the background, so this resolves fast.
    // Wrapped in try/catch so a network hiccup never leaves the user
    // stuck on the current screen.
    try {
      await api.logout();
    } catch {
      // Tokens are already cleared by api.logout(); fall through.
    }
    if (refreshTimer.current) {
      clearTimeout(refreshTimer.current);
      refreshTimer.current = null;
    }
    setUser(null);
    setSessionExpired(false);
  }, []);

  const setup = useCallback(async (email: string, password: string) => {
    const { user, tokens } = await api.setup(email, password);
    setUser(user);
    setSetupRequired(false);
    setSessionExpired(false);
    setTokens(tokens);
    scheduleTokenRefresh(tokens);
  }, [scheduleTokenRefresh]);

  return (
    <AuthContext.Provider
      value={{
        user,
        isAuthenticated: !!user,
        isLoading,
        setupRequired,
        sessionExpired,
        login,
        logout,
        setup,
        refreshUser,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

// eslint-disable-next-line react-refresh/only-export-components
export function useAuth(): AuthContextType {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
