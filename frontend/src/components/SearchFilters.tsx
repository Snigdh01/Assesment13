'use client';
import { useState } from 'react';
import { fieldErrors, searchSchema, type FieldErrors } from '@/lib/schemas';
import { Field } from './ui';

export type Filters = { q?: string; city?: string; minRent?: number; maxRent?: number; bedrooms?: number; sort: 'newest' | 'rent_asc' | 'rent_desc' };
export default function SearchFilters({ onSearch }: { onSearch: (f: Filters) => void }) {
  const [v, setV] = useState({ q: '', city: '', minRent: '', maxRent: '', bedrooms: '', sort: 'newest' });
  const [errors, setErrors] = useState<FieldErrors>({});
  const set = (k: string) => (e: { target: { value: string } }) => setV((s) => ({ ...s, [k]: e.target.value }));
  function submit(e: React.FormEvent) {
    e.preventDefault();
    const clean = Object.fromEntries(Object.entries(v).filter(([, x]) => x !== ''));
    const r = searchSchema.safeParse(clean);
    if (!r.success) return setErrors(fieldErrors(r.error));
    setErrors({}); onSearch(r.data as Filters);
  }
  return (
    <form onSubmit={submit} noValidate className="card grid gap-3 sm:grid-cols-3 lg:grid-cols-6" aria-label="Search filters">
      <Field label="Keyword" error={errors.q}>{(p) => <input {...p} className="input" value={v.q} onChange={set('q')} />}</Field>
      <Field label="City" error={errors.city}>{(p) => <input {...p} className="input" value={v.city} onChange={set('city')} />}</Field>
      <Field label="Min rent" error={errors.minRent}>{(p) => <input {...p} type="number" min={0} className="input" value={v.minRent} onChange={set('minRent')} />}</Field>
      <Field label="Max rent" error={errors.maxRent}>{(p) => <input {...p} type="number" min={0} className="input" value={v.maxRent} onChange={set('maxRent')} />}</Field>
      <Field label="Min bedrooms" error={errors.bedrooms}>{(p) => <input {...p} type="number" min={0} className="input" value={v.bedrooms} onChange={set('bedrooms')} />}</Field>
      <Field label="Sort">{(p) => (<select {...p} className="input" value={v.sort} onChange={set('sort')}><option value="newest">Newest</option><option value="rent_asc">Rent: low to high</option><option value="rent_desc">Rent: high to low</option></select>)}</Field>
      <div className="sm:col-span-3 lg:col-span-6"><button className="btn" type="submit">Search</button></div>
    </form>
  );
}
