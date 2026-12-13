import { z } from 'zod';
export const loginSchema = z.object({ email: z.string().email('Enter a valid email'), password: z.string().min(1, 'Password is required') });
export const registerSchema = loginSchema.extend({
  name: z.string().trim().min(1, 'Name is required'),
  password: z.string().min(10, 'Use at least 10 characters'),
  role: z.enum(['owner', 'broker', 'prospective_tenant']),
});
export const searchSchema = z.object({
  q: z.string().max(100).optional(), city: z.string().max(100).optional(),
  minRent: z.coerce.number().min(0, 'Min rent cannot be negative').optional(),
  maxRent: z.coerce.number().min(0).optional(), bedrooms: z.coerce.number().int().min(0).max(20).optional(),
  sort: z.enum(['newest', 'rent_asc', 'rent_desc']).default('newest'),
}).refine((v) => v.minRent === undefined || v.maxRent === undefined || v.minRent <= v.maxRent, { path: ['maxRent'], message: 'Max rent must be at least min rent' });
export const applicationSchema = z.object({
  desired_start: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose a start date'),
  term_months: z.coerce.number().int().min(1, 'At least 1 month').max(60, 'At most 60 months'),
  monthly_income: z.coerce.number().min(0).optional(), note: z.string().max(2000).optional(),
});
export const inquirySchema = z.object({ message: z.string().trim().min(5, 'Write at least 5 characters').max(2000) });
export const maintenanceSchema = z.object({
  unit_id: z.string().uuid('Choose a unit'), title: z.string().trim().min(3, 'Title needs at least 3 characters').max(160),
  description: z.string().trim().min(5, 'Describe the problem (5+ characters)').max(4000), priority: z.enum(['low', 'normal', 'high', 'urgent']),
});
export const propertySchema = z.object({ name: z.string().trim().min(1, 'Name is required'), address_line: z.string().trim().min(1, 'Address is required'), city: z.string().trim().min(1, 'City is required') });
export type FieldErrors = Record<string, string>;
export function fieldErrors(err: z.ZodError): FieldErrors {
  const out: FieldErrors = {};
  for (const i of err.issues) out[i.path.join('.') || '_'] ??= i.message;
  return out;
}
