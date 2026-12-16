import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { api, getSessionToken, setSessionToken } from '../lib/api';
import type { AiMode, AuthUser, UserRole } from '../types';

interface AuthContextValue {
  user: AuthUser | null;
  aiMode: AiMode;
  loading: boolean;
  sseConnected: boolean;
  sseVersion: number;
  theme: 'dark' | 'light';
  toggleTheme: () => void;
  refreshMe: () => Promise<void>;
  setUser: (u: AuthUser | null) => void;
  setAiMode: (m: AiMode) => void;
  completeAuth: (user: AuthUser, token: string | undefined, aiMode: AiMode) => void;
  demoLogin: (role: UserRole) => Promise<void>;
  logout: () => Promise<void>;
  canWrite: boolean;
  isAdmin: boolean;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function readSavedTheme(): 'dark' | 'light' {
  try {
    return window.localStorage.getItem('sentinelops_theme') === 'light' ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [aiMode, setAiMode] = useState<AiMode>('demo');
  const [loading, setLoading] = useState(true);
  const [sseConnected, setSseConnected] = useState(false);
  const [sseVersion, setSseVersion] = useState(0);
  const [theme, setTheme] = useState<'dark' | 'light'>(readSavedTheme);

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') root.classList.add('dark');
    else root.classList.remove('dark');
    try {
      window.localStorage.setItem('sentinelops_theme', theme);
    } catch {
      // Ignore storage access restrictions inside sandboxed iframes
    }
  }, [theme]);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  }, []);

  const completeAuth = useCallback((u: AuthUser, token: string | undefined, mode: AiMode) => {
    if (token) setSessionToken(token);
    setUser(u);
    setAiMode(mode);
  }, []);

  const refreshMe = useCallback(async () => {
    try {
      const data = await api.get<{ user: AuthUser; aiMode: AiMode }>('/api/v1/auth/me');
      setUser(data.user);
      setAiMode(data.aiMode);
    } catch {
      setSessionToken(null);
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshMe();
    const onUnauth = () => {
      setUser(null);
      setSseConnected(false);
    };
    window.addEventListener('sentinelops:unauthorized', onUnauth);
    return () => window.removeEventListener('sentinelops:unauthorized', onUnauth);
  }, [refreshMe]);

  // Persistent real-time Server-Sent Events connection when authenticated.
  // Passes Bearer token via ?token= so SSE also succeeds inside cross-site preview iframes where cookies are blocked.
  useEffect(() => {
    if (!user) {
      setSseConnected(false);
      return;
    }
    const token = getSessionToken();
    const streamUrl = token ? `/api/v1/events/stream?token=${encodeURIComponent(token)}` : '/api/v1/events/stream';
    const es = new EventSource(streamUrl, { withCredentials: true });
    const bump = () => setSseVersion((v) => v + 1);

    es.addEventListener('connected', () => setSseConnected(true));
    es.addEventListener('incident_created', bump);
    es.addEventListener('incident_updated', bump);
    es.addEventListener('deduplicated', bump);
    es.addEventListener('timeline_appended', bump);
    es.addEventListener('investigation_update', bump);
    es.addEventListener('investigation_completed', bump);
    es.addEventListener('investigation_failed', bump);
    es.onopen = () => setSseConnected(true);
    es.onerror = () => setSseConnected(false);

    return () => {
      es.close();
      setSseConnected(false);
    };
  }, [user]);

  const demoLogin = useCallback(
    async (role: UserRole) => {
      const data = await api.post<{ user: AuthUser; token?: string; aiMode: AiMode }>('/api/v1/auth/demo-login', { role });
      completeAuth(data.user, data.token, data.aiMode);
    },
    [completeAuth]
  );

  const logout = useCallback(async () => {
    try {
      await api.post('/api/v1/auth/logout');
    } finally {
      setSessionToken(null);
      setUser(null);
    }
  }, []);

  const canWrite = user ? user.role === 'admin' || user.role === 'oncall' : false;
  const isAdmin = user?.role === 'admin';

  return (
    <AuthContext.Provider
      value={{
        user,
        aiMode,
        loading,
        sseConnected,
        sseVersion,
        theme,
        toggleTheme,
        refreshMe,
        setUser,
        setAiMode,
        completeAuth,
        demoLogin,
        logout,
        canWrite,
        isAdmin,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
