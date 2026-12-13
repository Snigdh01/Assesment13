'use client';
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { api, tokens } from './api';
import type { User } from './types';

interface Ctx { user: User | null; ready: boolean; login(email: string, password: string): Promise<void>; logout(): Promise<void> }
const AuthContext = createContext<Ctx | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    (async () => {
      try { if (tokens.refresh) setUser((await api<User>('/auth/me')).data); } catch { tokens.clear(); }
      setReady(true);
    })();
  }, []);
  const login = useCallback(async (email: string, password: string) => {
    const { data } = await api<{ accessToken: string; refreshToken: string; user: User }>('/auth/login', { method: 'POST', body: { email, password }, auth: false });
    tokens.set(data.accessToken, data.refreshToken);
    setUser(data.user);
  }, []);
  const logout = useCallback(async () => {
    const rt = tokens.refresh;
    try { if (rt) await api('/auth/logout', { method: 'POST', body: { refreshToken: rt }, auth: false }); } catch { /* best effort */ }
    tokens.clear(); setUser(null);
  }, []);
  return <AuthContext.Provider value={{ user, ready, login, logout }}>{children}</AuthContext.Provider>;
}
export function useAuth() {
  const c = useContext(AuthContext);
  if (!c) throw new Error('useAuth must be used inside AuthProvider');
  return c;
}
export const isManager = (u: User | null) => !!u && ['owner', 'broker', 'admin'].includes(u.role);
export const isTenant = (u: User | null) => !!u && ['prospective_tenant', 'active_tenant'].includes(u.role);
