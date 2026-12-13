const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const config = require('./config');
const { pool } = require('./db');
const metrics = require('./metrics');
const { requestContext, notFound, errorHandler, wrap } = require('./middleware');

function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(requestContext);
  app.use(helmet());
  app.use(cors({ origin: config.corsOrigin.split(','), credentials: false }));
  // rawBody is kept for webhook HMAC verification
  app.use(express.json({ limit: '3mb', verify: (req, _res, buf) => { req.rawBody = buf; } }));

  app.get('/health', (_req, res) => res.json({ status: 'ok' }));                       // liveness
  app.get('/ready', wrap(async (_req, res) => {                                           // readiness: can we reach the database?
    try { await pool.query('SELECT 1'); res.json({ status: 'ready' }); } catch { res.status(503).json({ status: 'not_ready' }); }
  }));
  app.get('/metrics', (_req, res) => res.type('text/plain').send(metrics.render()));

  const v1 = express.Router();
  v1.use('/auth', require('./routes/auth'));
  v1.use('/webhooks', require('./routes/webhooks'));      // unauthenticated, HMAC-verified
  v1.use(require('./routes/listings'));                    // public search/detail first, then authenticated management
  v1.use(require('./routes/properties'));
  v1.use(require('./routes/leads'));
  v1.use(require('./routes/applications'));
  v1.use(require('./routes/leases'));
  v1.use(require('./routes/payments'));
  v1.use(require('./routes/maintenance'));
  v1.use(require('./routes/documents'));
  v1.use(require('./routes/analytics'));
  v1.use(require('./routes/admin'));
  app.use('/api/v1', v1);

  app.use(notFound);
  app.use(errorHandler);
  return app;
}
module.exports = { createApp };
