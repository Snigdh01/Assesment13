import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, ApiError, tokens } from '@/lib/api';

const json = (status: number, body: unknown) => new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
beforeEach(() => { tokens.clear(); });
afterEach(() => { vi.restoreAllMocks(); });

describe('api client', () => {
  it('attaches the bearer token and unwraps data + meta', async () => {
    tokens.set('tok-1');
    const f = vi.spyOn(globalThis, 'fetch').mockResolvedValue(json(200, { data: [1], meta: { page: 1, pageSize: 20, total: 1, totalPages: 1 } }));
    const r = await api<number[]>('/x');
    expect(r.data).toEqual([1]); expect(r.meta?.total).toBe(1);
    expect((f.mock.calls[0][1] as RequestInit).headers).toMatchObject({ authorization: 'Bearer tok-1' });
  });
  it('maps the API error envelope to ApiError with field details and request id', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(json(422, { error: { code: 'VALIDATION_ERROR', message: 'Request validation failed', details: [{ field: 'email', message: 'Invalid' }], requestId: 'r-1' } }));
    await expect(api('/x', { auth: false })).rejects.toMatchObject({ status: 422, code: 'VALIDATION_ERROR', requestId: 'r-1', details: [{ field: 'email' }] });
  });
  it('turns network failures into a friendly ApiError (no raw exception text)', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Failed to fetch 10.0.0.5'));
    const e = await api('/x').catch((x) => x);
    expect(e).toBeInstanceOf(ApiError); expect(e.code).toBe('NETWORK_ERROR'); expect(e.message).not.toMatch(/10\.0\.0\.5/);
  });
  it('on 401 refreshes once and retries the original request', async () => {
    tokens.set('old', 'refresh-1');
    const f = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(json(401, { error: { code: 'UNAUTHENTICATED', message: 'expired' } }))
      .mockResolvedValueOnce(json(200, { data: { accessToken: 'new', refreshToken: 'refresh-2' } }))
      .mockResolvedValueOnce(json(200, { data: 'ok' }));
    const r = await api<string>('/secure');
    expect(r.data).toBe('ok'); expect(f).toHaveBeenCalledTimes(3);
    expect(tokens.access).toBe('new'); expect(tokens.refresh).toBe('refresh-2');
  });
  it('if refresh fails the session is cleared and the 401 surfaces', async () => {
    tokens.set('old', 'refresh-1');
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(json(401, { error: { code: 'UNAUTHENTICATED', message: 'expired' } })).mockResolvedValueOnce(json(401, { error: { code: 'UNAUTHENTICATED', message: 'bad' } }));
    await expect(api('/secure')).rejects.toMatchObject({ status: 401 });
    expect(tokens.access).toBeNull(); expect(tokens.refresh).toBeNull();
  });
  it('handles 204 and non-JSON error bodies', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(json(204, null)).mockResolvedValueOnce(new Response('<html>502</html>', { status: 502 }));
    expect((await api('/x', { method: 'POST' })).data).toBeUndefined();
    await expect(api('/y')).rejects.toMatchObject({ status: 502, message: 'Something went wrong' });
  });
});
