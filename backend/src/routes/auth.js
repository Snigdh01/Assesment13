const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const { z } = require('zod');
const config = require('../config');
const { query, tx } = require('../db');
const { E } = require('../errors');
const { wrap, validate, authenticate, rateLimit } = require('../middleware');
const router = express.Router();

const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const registerSchema = z.object({
  email: z.string().email().max(254).transform((s) => s.toLowerCase()),
  password: z.string().min(10, 'must be at least 10 characters').max(128),
  name: z.string().trim().min(1).max(120),
  role: z.enum(['owner', 'broker', 'prospective_tenant']),   // privileged roles can only be granted by an admin
});
const loginSchema = z.object({ email: z.string().email().transform((s) => s.toLowerCase()), password: z.string().min(1).max(128) });
const refreshSchema = z.object({ refreshToken: z.string().min(20).max(200) });

const accessToken = (u) => jwt.sign({ sub: u.id, role: u.role, tv: u.token_version }, config.jwtSecret, { algorithm: 'HS256', expiresIn: config.accessTtl });
async function issueRefresh(db, userId, familyId = crypto.randomUUID()) {
  const token = crypto.randomBytes(32).toString('hex');
  await db.query('INSERT INTO refresh_tokens(user_id,family_id,token_hash,expires_at) VALUES ($1,$2,$3, now() + ($4 || \' days\')::interval)', [userId, familyId, sha(token), String(config.refreshTtlDays)]);
  return token;
}
const publicUser = (u) => ({ id: u.id, email: u.email, name: u.name, role: u.role });

router.post('/register', rateLimit(config.rateLimitLogin), validate(registerSchema), wrap(async (req, res) => {
  const { email, password, name, role } = req.body;
  const hash = await bcrypt.hash(password, 10);
  const { rows } = await query('INSERT INTO users(email,password_hash,name,role) VALUES ($1,$2,$3,$4) RETURNING *', [email, hash, name, role]);
  res.status(201).json({ data: { user: publicUser(rows[0]) } });
}));

router.post('/login', rateLimit(config.rateLimitLogin), validate(loginSchema), wrap(async (req, res) => {
  const { rows } = await query('SELECT * FROM users WHERE email=$1', [req.body.email]);
  const u = rows[0];
  // identical response for unknown email and wrong password (no account enumeration)
  const ok = u && u.is_active && (await bcrypt.compare(req.body.password, u.password_hash));
  if (!ok) throw E.unauthenticated('Invalid email or password');
  const refreshToken = await issueRefresh({ query }, u.id);
  res.json({ data: { accessToken: accessToken(u), refreshToken, expiresIn: config.accessTtl, user: publicUser(u) } });
}));

router.post('/refresh', rateLimit(config.rateLimitLogin), validate(refreshSchema), wrap(async (req, res) => {
  const out = await tx(async (c) => {
    const { rows } = await c.query('SELECT * FROM refresh_tokens WHERE token_hash=$1 FOR UPDATE', [sha(req.body.refreshToken)]);
    const t = rows[0];
    if (!t) return { fail: 'Invalid refresh token' };
    if (t.revoked_at) {   // reuse of a rotated token => likely theft: kill the whole family
      await c.query('UPDATE refresh_tokens SET revoked_at=now() WHERE family_id=$1 AND revoked_at IS NULL', [t.family_id]);
      return { fail: 'Refresh token reuse detected' };
    }
    if (new Date(t.expires_at) < new Date()) return { fail: 'Refresh token expired' };
    const ur = await c.query('SELECT * FROM users WHERE id=$1', [t.user_id]);
    const u = ur.rows[0];
    if (!u || !u.is_active) return { fail: 'Invalid refresh token' };
    await c.query('UPDATE refresh_tokens SET revoked_at=now() WHERE id=$1', [t.id]);
    return { u, refreshToken: await issueRefresh(c, u.id, t.family_id) };
  });
  if (out.fail) throw E.unauthenticated(out.fail);
  res.json({ data: { accessToken: accessToken(out.u), refreshToken: out.refreshToken, expiresIn: config.accessTtl } });
}));

router.post('/logout', validate(refreshSchema), wrap(async (req, res) => {
  await query('UPDATE refresh_tokens SET revoked_at=now() WHERE token_hash=$1 AND revoked_at IS NULL', [sha(req.body.refreshToken)]);
  res.status(204).end();
}));

router.post('/logout-all', authenticate, wrap(async (req, res) => {
  await tx(async (c) => {
    await c.query('UPDATE users SET token_version=token_version+1 WHERE id=$1', [req.user.id]);
    await c.query('UPDATE refresh_tokens SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL', [req.user.id]);
  });
  res.status(204).end();
}));

router.get('/me', authenticate, (req, res) => res.json({ data: publicUser(req.user) }));
module.exports = router;
