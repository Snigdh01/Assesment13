const counters = new Map();
const start = Date.now();
function inc(name, labels = {}) {
  const key = `${name}{${Object.entries(labels).map(([k, v]) => `${k}="${v}"`).join(',')}}`;
  counters.set(key, (counters.get(key) || 0) + 1);
}
function render() {
  const lines = [`# TYPE propertysphere_uptime_seconds gauge`, `propertysphere_uptime_seconds ${Math.round((Date.now() - start) / 1000)}`, `# TYPE propertysphere_http_requests_total counter`];
  for (const [k, v] of counters) lines.push(`${k} ${v}`);
  return lines.join('\n') + '\n';
}
module.exports = { inc, render };
