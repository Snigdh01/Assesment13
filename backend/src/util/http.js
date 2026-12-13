const { z } = require('zod');
const paging = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});
const uuid = z.string().uuid();
const dateStr = z.string().refine(require('./dates').isDate, 'must be a valid date (YYYY-MM-DD)');
const meta = (page, pageSize, total) => ({ page, pageSize, total, totalPages: Math.ceil(total / pageSize) });
module.exports = { paging, uuid, dateStr, meta };
