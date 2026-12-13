const d = require('../src/util/dates');
describe('date + rent helpers', () => {
  test('addMonths clamps to month end (31 Jan -> 28 Feb, 29 in leap year)', () => {
    expect(d.addMonths('2026-01-31', 1)).toBe('2026-02-28');
    expect(d.addMonths('2028-01-31', 1)).toBe('2028-02-29');
    expect(d.addMonths('2026-11-15', 3)).toBe('2027-02-15');
  });
  test('leaseEnd is inclusive (12 months from 1 Jan ends 31 Dec)', () => {
    expect(d.leaseEnd('2026-01-01', 12)).toBe('2026-12-31');
    expect(d.leaseEnd('2026-01-31', 1)).toBe('2026-02-27');
  });
  test('rent schedule has one instalment per month with clamped due dates', () => {
    const s = d.buildRentSchedule('2026-01-31', 4, 1000);
    expect(s.map((x) => x.due_date)).toEqual(['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30']);
    expect(s.every((x) => x.amount_due === 1000)).toBe(true);
  });
  test('isDate rejects impossible dates', () => {
    expect(d.isDate('2026-02-30')).toBe(false);
    expect(d.isDate('2026-2-3')).toBe(false);
    expect(d.isDate('2026-02-28')).toBe(true);
  });
  test('cents avoids floating point drift', () => { expect(d.cents(0.1 + 0.2)).toBe(30); });
});
