const express = require('express');
const { z } = require('zod');
const path = require('path');
const { query } = require('../db');
const { E } = require('../errors');
const { wrap, validate, authenticate } = require('../middleware');
const { propertyLevel, isManager, audit } = require('../authz');
const { uuid } = require('../util/http');
const storage = require('../integrations/storage');
const router = express.Router();
router.use(authenticate);

const MAX_BYTES = 2 * 1024 * 1024;
const MAGIC = { 'application/pdf': [0x25, 0x50, 0x44, 0x46], 'image/png': [0x89, 0x50, 0x4e, 0x47], 'image/jpeg': [0xff, 0xd8, 0xff] };
const schema = z.object({
  kind: z.enum(['lease_agreement', 'id_proof', 'receipt', 'maintenance_photo', 'other']),
  filename: z.string().trim().min(1).max(200), mime_type: z.enum(Object.keys(MAGIC)),
  content_base64: z.string().min(4).max(Math.ceil(MAX_BYTES * 1.4)),
  lease_id: uuid.optional(), maintenance_id: uuid.optional(),
}).refine((v) => !!v.lease_id !== !!v.maintenance_id, { message: 'provide exactly one of lease_id or maintenance_id', path: ['lease_id'] });

// Access rule (shared by upload + download). Returns null when the user has no business seeing the document (callers answer 404, not 403).
async function relation(user, doc) {
  const level = user.role === 'admin' ? 'admin' : await propertyLevel(user, doc.property_id);
  let tenant = false, requester = false, assignee = false;
  if (doc.lease_id) tenant = (await query('SELECT 1 FROM leases WHERE id=$1 AND tenant_id=$2', [doc.lease_id, user.id])).rows.length > 0;
  if (doc.maintenance_id) {
    const m = (await query('SELECT requester_id, assigned_to FROM maintenance_requests WHERE id=$1', [doc.maintenance_id])).rows[0] || {};
    requester = m.requester_id === user.id; assignee = m.assigned_to === user.id;
  }
  return { level, tenant, requester, assignee, uploader: doc.uploaded_by === user.id };
}
function canRead(doc, r) {
  if (r.level === 'admin' || r.uploader) return true;
  switch (doc.kind) {
    case 'id_proof': return r.tenant || r.level === 'owner';                       // identity documents: tenant + owner only (not brokers / facility staff)
    case 'lease_agreement': case 'receipt': return r.tenant || isManager(r.level);
    case 'maintenance_photo': return r.requester || r.assignee || isManager(r.level);
    default: return r.tenant || r.requester || r.assignee || isManager(r.level);
  }
}

router.post('/documents', validate(schema), wrap(async (req, res) => {
  const b = req.body;
  const ctx = b.lease_id
    ? (await query('SELECT u.property_id FROM leases l JOIN units u ON u.id=l.unit_id WHERE l.id=$1', [b.lease_id])).rows[0]
    : (await query('SELECT u.property_id FROM maintenance_requests m JOIN units u ON u.id=m.unit_id WHERE m.id=$1', [b.maintenance_id])).rows[0];
  if (!ctx) throw E.notFound();
  const probe = { property_id: ctx.property_id, lease_id: b.lease_id, maintenance_id: b.maintenance_id, kind: b.kind, uploaded_by: req.user.id };
  const rel = await relation(req.user, probe);
  const related = rel.tenant || rel.requester || rel.assignee || !!rel.level;
  if (!related) throw E.notFound();
  if (b.kind === 'lease_agreement' && !isManager(rel.level)) throw E.forbidden('Only property managers can upload lease agreements');
  if (b.kind === 'id_proof' && !rel.tenant) throw E.forbidden('Identity documents can only be uploaded by the tenant of the lease');
  const buf = Buffer.from(b.content_base64, 'base64');
  if (!buf.length || buf.length > MAX_BYTES) throw E.validation([{ field: 'content_base64', message: `file must be 1 byte to ${MAX_BYTES} bytes` }]);
  if (!MAGIC[b.mime_type].every((byte, i) => buf[i] === byte)) throw E.validation([{ field: 'content_base64', message: 'file content does not match the declared mime_type' }]);
  const key = await storage.put(buf);
  const filename = path.basename(b.filename).replace(/[^\w.\- ]/g, '_');   // display only: never used as a path
  const { rows } = await query(
    `INSERT INTO documents(kind,lease_id,maintenance_id,property_id,uploaded_by,filename,mime_type,size_bytes,storage_key) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
     RETURNING id,kind,lease_id,maintenance_id,filename,mime_type,size_bytes,created_at`,
    [b.kind, b.lease_id || null, b.maintenance_id || null, ctx.property_id, req.user.id, filename, b.mime_type, buf.length, key]);
  await audit({ query }, req, 'document.upload', 'document', rows[0].id, { kind: b.kind });
  res.status(201).json({ data: rows[0] });
}));

router.get('/documents/:id/download', wrap(async (req, res) => {
  const doc = (await query('SELECT * FROM documents WHERE id=$1', [req.params.id])).rows[0];
  if (!doc) throw E.notFound();
  const rel = await relation(req.user, doc);
  if (!canRead(doc, rel)) throw E.notFound();                    // 404 (not 403) so document ids cannot be probed
  const buf = await storage.get(doc.storage_key);
  await audit({ query }, req, 'document.download', 'document', doc.id);
  res.set({
    'Content-Type': doc.mime_type, 'Content-Disposition': `attachment; filename="${doc.filename.replace(/"/g, '')}"`,
    'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-store',
  }).send(buf);
}));

router.get('/documents', wrap(async (req, res) => {
  const q = z.object({ lease_id: uuid.optional(), maintenance_id: uuid.optional() }).parse(req.query);
  const { rows } = await query(
    `SELECT id,kind,lease_id,maintenance_id,property_id,uploaded_by,filename,mime_type,size_bytes,created_at FROM documents
      WHERE ($1::uuid IS NULL OR lease_id=$1) AND ($2::uuid IS NULL OR maintenance_id=$2) ORDER BY created_at DESC LIMIT 200`, [q.lease_id || null, q.maintenance_id || null]);
  const out = [];
  for (const d of rows) if (canRead(d, await relation(req.user, d))) out.push(d);    // list is filtered by the same rule as download
  res.json({ data: out });
}));
module.exports = router;
