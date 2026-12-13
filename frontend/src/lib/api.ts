import type { Meta } from './types';

export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000/api/v1';

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: { field: string; message: string }[], public requestId?: string) {
    super(message);
  }
}

// Access token lives in memory only. Refresh token is kept in sessionStorage (cleared when the tab closes).
// Trade-off documented in docs/architecture.md: an httpOnly-cookie BFF would be stronger against XSS.
let accessToken: string | null = null;
const RT = 'ps_refresh';
export const tokens = {
  get access() { return accessToken; },
  set(access: string, refresh?: string) { accessToken = access; if (refresh) sessionStorage.setItem(RT, refresh); },
  get refresh() { return typeof window === 'undefined' ? null : sessionStorage.getItem(RT); },
  clear() { accessToken = null; if (typeof window !== 'undefined') sessionStorage.removeItem(RT); },
};

let refreshing: Promise<boolean> | null = null;
async function refreshTokens(): Promise<boolean> {
  const rt = tokens.refresh;
  if (!rt) return false;
  refreshing ??= (async () => {
    try {
      const res = await fetch(`${API_URL}/auth/refresh`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ refreshToken: rt }) });
      if (!res.ok) return false;
      const { data } = await res.json();
      tokens.set(data.accessToken, data.refreshToken);
      return true;
    } catch { return false; } finally { setTimeout(() => { refreshing = null; }, 0); }
  })();
  return refreshing;
}

export interface Opts { method?: string; body?: unknown; auth?: boolean; headers?: Record<string, string>; _retried?: boolean }
export async function api<T>(path: string, opts: Opts = {}): Promise<{ data: T; meta?: Meta; raw: Record<string, unknown> }> {
  const { method = 'GET', body, auth = true, headers = {} } = opts;
  const h: Record<string, string> = { ...headers };
  if (body !== undefined) h['content-type'] = 'application/json';
  if (auth && tokens.access) h.authorization = `Bearer ${tokens.access}`;
  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch {
    throw new ApiError(0, 'NETWORK_ERROR', 'Cannot reach the server. Check your connection and try again.');
  }
  if (res.status === 401 && auth && !opts._retried && (await refreshTokens())) return api<T>(path, { ...opts, _retried: true });
  if (res.status === 204) return { data: undefined as T, raw: {} };
  let json: Record<string, any> = {};
  try { json = await res.json(); } catch { /* non-JSON error body */ }
  if (!res.ok) {
    const e = json.error ?? {};
    if (res.status === 401) tokens.clear();
    throw new ApiError(res.status, e.code ?? 'UNKNOWN', e.message ?? 'Something went wrong', e.details, e.requestId);
  }
  return { data: json.data as T, meta: json.meta as Meta | undefined, raw: json };
}
export const friendly = (e: unknown) => (e instanceof ApiError ? e.message : 'Something went wrong');
