// Structured JSON logs. Sensitive keys are redacted before logging.
const REDACT = new Set(['password', 'password_hash', 'token', 'refreshToken', 'accessToken', 'authorization', 'content_base64', 'secret']);
function clean(obj) {
  if (!obj || typeof obj !== 'object') return obj;
  const out = Array.isArray(obj) ? [] : {};
  for (const [k, v] of Object.entries(obj)) out[k] = REDACT.has(k) ? '[REDACTED]' : clean(v);
  return out;
}
function log(level, msg, fields = {}) {
  if (process.env.NODE_ENV === 'test' && !process.env.LOG_IN_TEST) return;
  process.stdout.write(JSON.stringify({ ts: new Date().toISOString(), level, msg, ...clean(fields) }) + '\n');
}
module.exports = { info: (m, f) => log('info', m, f), warn: (m, f) => log('warn', m, f), error: (m, f) => log('error', m, f) };
