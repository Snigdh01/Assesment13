const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const { ZodError } = require('zod');
const config = require('./config');
const { AppError, E } = require('./errors');
const { query } = require('./db');
const logger = require('./logger');
const metrics = require('./metrics');

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

function requestContext(req, res, next) {
  const incoming = req.headers['x-request-id'];
  req.id = typeof incoming === 'string' && /^[\w-]{8,64}$/.test(incoming) ? incoming : crypto.randomUUID();
  res.setHeader('X-Request-Id', req.id);
  const started = Date.now();
  res.on('finish', () => {
    const route = req.route ? `${req.baseUrl}${req.route.path}` : 'unmatched';
    metrics.inc('propertysphere_http_requests_total', { method: req.method, route, status: res.statusCode });
    logger.info('request', { requestId: req.id, method: req.method, path: req.originalUrl.split('?')[0], status: res.statusCode, ms: Date.now() - started, userId: req.user && req.user.id });
  });
  next();
}

async function authenticate(req, _res, next) {
  if (req.user) return next();   // already authenticated by an earlier router
  try {
    const [scheme, token] = (req.headers.authorization || '').split(' ');
    if (scheme !== 'Bearer' || !token) throw E.unauthenticated();
    let payload;
    try { payload = jwt.verify(token, config.jwtSecret, { algorithms: ['HS256'] }); } catch { throw E.unauthenticated('Invalid or expired token'); }
    const { rows } = await query('SELECT id,email,name,role,token_version,is_active FROM users WHERE id=$1', [payload.sub]);
    const u = rows[0];
    // token_version lets us revoke every outstanding access token (logout-all / password change / role change)
    if (!u || !u.is_active || u.token_version !== payload.tv) throw E.unauthenticated('Invalid or expired token');
    req.user = u;
    next();
  } catch (e) { next(e); }
}

const requireRole = (...roles) => (req, _res, next) =>
  roles.includes(req.user.role) ? next() : next(E.forbidden());

function validate(schema, where = 'body') {
  return (req, _res, next) => {
    try { req[where] = schema.parse(req[where]); next(); }
    catch (e) {
      if (e instanceof ZodError) return next(E.validation(e.issues.map((i) => ({ field: i.path.join('.'), message: i.message }))));
      next(e);
    }
  };
}

const buckets = new Map();
function rateLimit(limit, windowMs = 60000) {
  return (req, _res, next) => {
    const key = `${req.ip}:${req.baseUrl}${req.path}`;
    const now = Date.now();
    const b = buckets.get(key);
    if (!b || now > b.reset) { buckets.set(key, { n: 1, reset: now + windowMs }); return next(); }
    if (++b.n > limit) return next(new AppError(429, 'RATE_LIMITED', 'Too many requests, slow down'));
    next();
  };
}

function notFound(_req, _res, next) { next(E.notFound('Route not found')); }

// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, _next) {
  let e = err;
  if (err instanceof ZodError) e = E.validation(err.issues.map((i) => ({ field: i.path.join('.'), message: i.message })));
  else if (err.type === 'entity.parse.failed') e = E.badRequest('Malformed JSON body');
  else if (err.type === 'entity.too.large') e = new AppError(413, 'PAYLOAD_TOO_LARGE', 'Request body too large');
  else if (err.code === '22P02') e = E.badRequest('Invalid identifier format');          // bad uuid
  else if (err.code === '23P01') e = E.conflict('LEASE_OVERLAP', 'This unit already has an active lease overlapping these dates');
  else if (err.code === '23505') e = E.conflict('DUPLICATE', 'A record with these values already exists');
  else if (err.code === '23503') e = E.badRequest('Referenced record does not exist');
  if (!(e instanceof AppError)) {
    logger.error('unhandled error', { requestId: req.id, error: err.message, stack: err.stack });
    e = new AppError(500, 'INTERNAL_ERROR', 'Something went wrong');   // never leak internals to clients
  }
  res.status(e.status).json({ error: { code: e.code, message: e.message, details: e.details, requestId: req.id } });
}

module.exports = { wrap, requestContext, authenticate, requireRole, validate, rateLimit, notFound, errorHandler };
