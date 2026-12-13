import { describe, expect, it } from 'vitest';
import { applicationSchema, fieldErrors, loginSchema, maintenanceSchema, registerSchema, searchSchema } from '@/lib/schemas';

describe('form schemas (mirror the server rules; the server remains authoritative)', () => {
  it('login: rejects bad email / empty password', () => {
    expect(loginSchema.safeParse({ email: 'x', password: '' }).success).toBe(false);
    expect(loginSchema.safeParse({ email: 'a@b.co', password: 'p' }).success).toBe(true);
  });
  it('register: cannot choose privileged roles; password length', () => {
    const base = { name: 'N', email: 'a@b.co', password: 'LongEnough#1', role: 'prospective_tenant' };
    expect(registerSchema.safeParse(base).success).toBe(true);
    expect(registerSchema.safeParse({ ...base, role: 'admin' }).success).toBe(false);
    expect(fieldErrors((registerSchema.safeParse({ ...base, password: 'short' }) as any).error).password).toMatch(/10/);
  });
  it('search: coerces numbers, enforces min<=max', () => {
    const ok = searchSchema.safeParse({ minRent: '100', maxRent: '200', sort: 'rent_asc' });
    expect(ok.success && ok.data.minRent).toBe(100);
    const bad = searchSchema.safeParse({ minRent: '300', maxRent: '200' });
    expect(bad.success).toBe(false);
    expect(fieldErrors((bad as any).error).maxRent).toMatch(/at least/);
  });
  it('application: term bounds and date format', () => {
    expect(applicationSchema.safeParse({ desired_start: '2026-01-01', term_months: '12' }).success).toBe(true);
    expect(applicationSchema.safeParse({ desired_start: '', term_months: 12 }).success).toBe(false);
    expect(applicationSchema.safeParse({ desired_start: '2026-01-01', term_months: 61 }).success).toBe(false);
  });
  it('maintenance: requires a unit uuid and meaningful text', () => {
    expect(maintenanceSchema.safeParse({ unit_id: '', title: 'ab', description: 'x', priority: 'normal' }).success).toBe(false);
    expect(maintenanceSchema.safeParse({ unit_id: '123e4567-e89b-12d3-a456-426614174000', title: 'Leak', description: 'Tap leaks', priority: 'high' }).success).toBe(true);
  });
});
