const isProd = process.env.NODE_ENV === 'production';
const isTest = process.env.NODE_ENV === 'test';
function required(name, devDefault) {
  const v = process.env[name];
  if (v) return v;
  if (isProd) throw new Error(`Missing required env var ${name}`);
  return devDefault;
}
module.exports = {
  env: process.env.NODE_ENV || 'development',
  isProd, isTest,
  port: Number(process.env.PORT || 4000),
  databaseUrl: required('DATABASE_URL', 'postgres://ps:ps_dev_pass@localhost:5432/propertysphere'),
  jwtSecret: required('JWT_SECRET', 'dev-only-secret-change-me-dev-only-secret'),
  accessTtl: Number(process.env.ACCESS_TOKEN_TTL_SECONDS || 900),
  refreshTtlDays: Number(process.env.REFRESH_TOKEN_TTL_DAYS || 7),
  analyticsUrl: process.env.ANALYTICS_URL || 'http://localhost:8000',
  analyticsTimeoutMs: Number(process.env.ANALYTICS_TIMEOUT_MS || 3000),
  paymentSecret: required('PAYMENT_WEBHOOK_SECRET', 'dev-payment-sandbox-secret'),
  esignSecret: required('ESIGN_WEBHOOK_SECRET', 'dev-esign-sandbox-secret'),
  storageDir: process.env.STORAGE_DIR || './storage',
  corsOrigin: process.env.CORS_ORIGIN || 'http://localhost:3000',
  redisUrl: process.env.REDIS_URL || '',
  rateLimitLogin: isTest ? 10000 : 20,
};
