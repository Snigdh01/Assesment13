const config = require('./config');
const logger = require('./logger');
const { pool } = require('./db');
const { createApp } = require('./app');

const server = createApp().listen(config.port, () => logger.info('api listening', { port: config.port, env: config.env }));
// Graceful shutdown: stop accepting, let in-flight requests finish, close DB pool; hard-exit after 10s.
function shutdown(signal) {
  logger.info('shutting down', { signal });
  const t = setTimeout(() => process.exit(1), 10000); t.unref();
  server.close(async () => { await pool.end().catch(() => {}); process.exit(0); });
}
['SIGTERM', 'SIGINT'].forEach((s) => process.on(s, () => shutdown(s)));
