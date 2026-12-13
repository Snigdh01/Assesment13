// HMAC webhook verification shared by payment + e-sign sandboxes. Constant-time compare, timestamp tolerance (replay protection).
const crypto = require('crypto');
function sign(secret, timestamp, rawBody) {
  return crypto.createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex');
}
function header(secret, rawBody, timestamp = Math.floor(Date.now() / 1000)) {
  return `t=${timestamp},v1=${sign(secret, timestamp, rawBody)}`;
}
function verify(secret, headerValue, rawBody, toleranceSec = 300) {
  if (!headerValue || !rawBody) return false;
  const parts = Object.fromEntries(String(headerValue).split(',').map((p) => p.split('=')));
  const t = Number(parts.t);
  if (!t || !parts.v1 || Math.abs(Date.now() / 1000 - t) > toleranceSec) return false;
  const expected = Buffer.from(sign(secret, t, rawBody.toString('utf8')), 'hex');
  let got; try { got = Buffer.from(parts.v1, 'hex'); } catch { return false; }
  return got.length === expected.length && crypto.timingSafeEqual(got, expected);
}
module.exports = { sign, header, verify };
