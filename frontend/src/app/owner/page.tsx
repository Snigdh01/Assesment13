'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { DataState, Field, Protected, StatusBadge } from '@/components/ui';
import { api, friendly } from '@/lib/api';
import { inr, pct } from '@/lib/format';
import { fieldErrors, propertySchema, type FieldErrors } from '@/lib/schemas';
import type { Analytics, Property, Unit } from '@/lib/types';

function AnalyticsCard({ id }: { id: string }) {
  const q = useQuery({ queryKey: ['analytics', id], queryFn: () => api<Analytics>(`/analytics/properties/${id}`), retry: false });
  return (
    <DataState loading={q.isLoading} error={q.error}>
      {q.data && (<dl className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
        <div><dt className="text-slate-500">Occupancy</dt><dd className="font-semibold">{pct(q.data.data.occupancy_rate)} ({q.data.data.units_occupied}/{q.data.data.units_total})</dd></div>
        <div><dt className="text-slate-500">Arrears</dt><dd className="font-semibold">{inr(q.data.data.arrears_total)}</dd></div>
        <div><dt className="text-slate-500">NOI (annual)</dt><dd className="font-semibold">{inr(q.data.data.net_operating_income)}</dd></div>
        <div><dt className="text-slate-500">Indicative value*</dt><dd className="font-semibold">{inr(q.data.data.estimated_valuation)}</dd></div>
        <p className="col-span-full text-xs text-slate-500">*Direct-capitalisation indicator, not an appraisal. Assumptions: {q.data.data.assumptions.length} documented in the API response.</p>
      </dl>)}
    </DataState>
  );
}

function PropertyPanel({ p }: { p: Property }) {
  const qc = useQueryClient();
  const units = useQuery({ queryKey: ['units', p.id], queryFn: () => api<Unit[]>(`/properties/${p.id}/units`) });
  const [u, setU] = useState({ unit_number: '', bedrooms: '1', bathrooms: '1', monthly_rent: '' });
  const [msg, setMsg] = useState('');
  const add = useMutation({
    mutationFn: () => api(`/properties/${p.id}/units`, { method: 'POST', body: { unit_number: u.unit_number, bedrooms: Number(u.bedrooms), bathrooms: Number(u.bathrooms), monthly_rent: Number(u.monthly_rent) } }),
    onSuccess: () => { setMsg(''); setU({ ...u, unit_number: '', monthly_rent: '' }); qc.invalidateQueries({ queryKey: ['units', p.id] }); }, onError: (e) => setMsg(friendly(e)),
  });
  const list = useMutation({
    mutationFn: async (unit: Unit) => {
      const l = await api<{ id: string }>(`/units/${unit.id}/listings`, { method: 'POST', body: { title: `${unit.bedrooms} BHK – ${unit.unit_number}`, available_from: new Date().toISOString().slice(0, 10) } });
      await api(`/listings/${l.data.id}/publish`, { method: 'POST' });
    }, onSuccess: () => setMsg('Listing published.'), onError: (e) => setMsg(friendly(e)),
  });
  return (
    <section className="card space-y-3" aria-label={p.name}>
      <h2 className="text-lg font-semibold">{p.name} <span className="text-sm font-normal text-slate-500">· {p.address_line}, {p.city}</span></h2>
      <AnalyticsCard id={p.id} />
      <DataState loading={units.isLoading} error={units.error} empty={units.data?.data.length === 0} emptyText="No units yet.">
        <table className="w-full text-left text-sm"><caption className="sr-only">Units</caption>
          <thead><tr className="text-slate-500"><th scope="col">Unit</th><th scope="col">Beds</th><th scope="col">Rent</th><th scope="col">Status</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>{units.data?.data.map((x) => (<tr key={x.id} className="border-t"><td>{x.unit_number}</td><td>{x.bedrooms}</td><td>{inr(x.monthly_rent)}</td><td><StatusBadge value={x.status} /></td>
            <td><button className="btn btn-secondary" disabled={x.status !== 'vacant' || list.isPending} onClick={() => list.mutate(x)}>Publish listing</button></td></tr>))}</tbody></table>
      </DataState>
      <form className="grid gap-2 sm:grid-cols-5" onSubmit={(e) => { e.preventDefault(); add.mutate(); }} aria-label="Add unit">
        <Field label="Unit no.">{(f) => <input {...f} required className="input" value={u.unit_number} onChange={(e) => setU({ ...u, unit_number: e.target.value })} />}</Field>
        <Field label="Beds">{(f) => <input {...f} type="number" min={0} className="input" value={u.bedrooms} onChange={(e) => setU({ ...u, bedrooms: e.target.value })} />}</Field>
        <Field label="Baths">{(f) => <input {...f} type="number" min={0} className="input" value={u.bathrooms} onChange={(e) => setU({ ...u, bathrooms: e.target.value })} />}</Field>
        <Field label="Monthly rent">{(f) => <input {...f} type="number" min={1} required className="input" value={u.monthly_rent} onChange={(e) => setU({ ...u, monthly_rent: e.target.value })} />}</Field>
        <div className="self-end"><button className="btn" disabled={add.isPending}>Add unit</button></div>
      </form>
      {msg && <p role="status" className="text-sm text-slate-700">{msg}</p>}
    </section>
  );
}

export default function OwnerPortal() {
  const qc = useQueryClient();
  const props = useQuery({ queryKey: ['properties'], queryFn: () => api<Property[]>('/properties') });
  const [v, setV] = useState({ name: '', address_line: '', city: '' }); const [errors, setErrors] = useState<FieldErrors>({}); const [err, setErr] = useState('');
  const create = useMutation({ mutationFn: (b: typeof v) => api('/properties', { method: 'POST', body: b }), onSuccess: () => { setV({ name: '', address_line: '', city: '' }); qc.invalidateQueries({ queryKey: ['properties'] }); }, onError: (e) => setErr(friendly(e)) });
  return (
    <Protected roles={['owner', 'admin']}>
      <div className="space-y-4">
        <h1 className="text-2xl font-semibold">Owner portal</h1>
        <form className="card grid gap-3 sm:grid-cols-4" noValidate aria-label="Add property" onSubmit={(e) => { e.preventDefault(); const r = propertySchema.safeParse(v); if (!r.success) return setErrors(fieldErrors(r.error)); setErrors({}); setErr(''); create.mutate(r.data); }}>
          <Field label="Property name" error={errors.name}>{(f) => <input {...f} className="input" value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} />}</Field>
          <Field label="Address" error={errors.address_line}>{(f) => <input {...f} className="input" value={v.address_line} onChange={(e) => setV({ ...v, address_line: e.target.value })} />}</Field>
          <Field label="City" error={errors.city}>{(f) => <input {...f} className="input" value={v.city} onChange={(e) => setV({ ...v, city: e.target.value })} />}</Field>
          <div className="self-end"><button className="btn" disabled={create.isPending}>Add property</button></div>
          {err && <p role="alert" className="col-span-full text-sm text-red-700">{err}</p>}
        </form>
        <DataState loading={props.isLoading} error={props.error} empty={props.data?.data.length === 0} emptyText="No properties yet — add your first one above.">
          {props.data?.data.map((p) => <PropertyPanel key={p.id} p={p} />)}
        </DataState>
      </div>
    </Protected>
  );
}
