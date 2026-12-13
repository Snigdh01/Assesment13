// HTTP client for the FastAPI analytics/geospatial service: timeout + bounded retry (calls are pure/idempotent, so retry is safe).
const config = require('../config');
const { E } = require('../errors');
const logger = require('../logger');
let fetchImpl = (...a) => fetch(...a);
async function post(path, body, { retries = 2, requestId } = {}) {
  for (let attempt = 0; attempt <= retries; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), config.analyticsTimeoutMs);
    try {
      const res = await fetchImpl(`${config.analyticsUrl}${path}`, {
        method: 'POST', signal: ctrl.signal,
        headers: { 'content-type': 'application/json', 'x-request-id': requestId || '' },
        body: JSON.stringify(body),
      });
      if (res.status >= 500) throw new Error(`analytics ${res.status}`);
      if (!res.ok) throw E.badRequest('Analytics service rejected the request');
      return await res.json();
    } catch (e) {
      if (e.status) throw e;                       // 4xx: do not retry
      logger.warn('analytics call failed', { path, attempt, error: e.message, requestId });
      await new Promise((r) => setTimeout(r, 100 * 2 ** attempt));
    } finally { clearTimeout(timer); }
  }
  throw E.unavailable('Analytics service is unavailable, please try again shortly');
}
module.exports = { post, _setFetch: (f) => { fetchImpl = f; } };
