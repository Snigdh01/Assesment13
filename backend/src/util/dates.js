// Pure date helpers on 'YYYY-MM-DD' strings (UTC math, no local-timezone surprises).
const pad = (n) => String(n).padStart(2, '0');
const parse = (s) => { const [y, m, d] = s.split('-').map(Number); return { y, m, d }; };
const dim = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
function addMonths(s, n) {
  const { y, m, d } = parse(s);
  const t = y * 12 + (m - 1) + n;
  const ny = Math.floor(t / 12), nm = (t % 12) + 1;
  return `${ny}-${pad(nm)}-${pad(Math.min(d, dim(ny, nm)))}`;
}
function addDays(s, n) {
  const dt = new Date(`${s}T00:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() + n);
  return dt.toISOString().slice(0, 10);
}
const leaseEnd = (start, term) => addDays(addMonths(start, term), -1);
const today = () => new Date().toISOString().slice(0, 10);
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;
// Rent due on the same day-of-month as lease start, clamped to month end (e.g. 31 Jan -> 28/29 Feb).
function buildRentSchedule(start, term, amount) {
  return Array.from({ length: term }, (_, i) => ({ due_date: addMonths(start, i), amount_due: amount }));
}
const cents = (n) => Math.round(n * 100);
module.exports = { addMonths, addDays, leaseEnd, today, isDate, buildRentSchedule, cents };
