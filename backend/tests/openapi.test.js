// Documentation-drift guard: every route registered in Express must be in docs/openapi.json, and vice versa.
const fs = require('fs'); const path = require('path');
const { app, close } = require('./helpers');
afterAll(close);
function collect(stack, prefix = '', out = new Set()) {
  for (const l of stack) {
    if (l.route) {
      for (const m of Object.keys(l.route.methods)) out.add(`${m.toUpperCase()} ${prefix}${l.route.path}`.replace(/:(\w+)/g, '{$1}'));
    } else if (l.name === 'router' && l.handle.stack) {
      const src = l.regexp.source.replace('^', '').replace('\\/?(?=\\/|$)', '').replace(/\\\//g, '/').replace(/\(\?:\/\(\?=\$\)\)\?/, '');
      collect(l.handle.stack, prefix + (src === '(?:/(?=$))?' ? '' : src), out);
    }
  }
  return out;
}
test('openapi.json documents exactly the routes the app serves', () => {
  const spec = JSON.parse(fs.readFileSync(path.join(__dirname, '../../docs/openapi.json'), 'utf8'));
  const documented = new Set();
  for (const [p, ops] of Object.entries(spec.paths)) for (const m of Object.keys(ops)) {
    const full = ['/health', '/ready', '/metrics'].includes(p) ? p : `/api/v1${p}`;
    documented.add(`${m.toUpperCase()} ${full}`.replace(/\{\w+\}/g, '{}'));
  }
  const actual = new Set([...collect(app._router.stack)].map((s) => s.replace(/\{\w+\}/g, '{}')));
  expect([...actual].filter((x) => !documented.has(x)).sort()).toEqual([]);
  expect([...documented].filter((x) => !actual.has(x)).sort()).toEqual([]);
});
test('spec is structurally sound: unique operationIds, security on non-public ops', () => {
  const spec = JSON.parse(fs.readFileSync(path.join(__dirname, '../../docs/openapi.json'), 'utf8'));
  const ids = []; for (const ops of Object.values(spec.paths)) for (const o of Object.values(ops)) ids.push(o.operationId);
  expect(new Set(ids).size).toBe(ids.length);
  expect(spec.paths['/payments/intents'].post.parameters.some((p) => p.name === 'Idempotency-Key' && p.required)).toBe(true);
  expect(spec.paths['/leases/{id}'].get.security).toEqual([{ bearerAuth: [] }]);
});
