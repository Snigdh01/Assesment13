'use client';
import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { DataState, Field, Protected } from '@/components/ui';
import { api, ApiError, friendly } from '@/lib/api';
import { fieldErrors, maintenanceSchema, type FieldErrors } from '@/lib/schemas';
import type { Lease } from '@/lib/types';

export default function NewMaintenance() {
  const router = useRouter();
  const leases = useQuery({ queryKey: ['active-leases'], queryFn: () => api<Lease[]>('/leases?status=active&pageSize=50') });
  const [v, setV] = useState({ unit_id: '', title: '', description: '', priority: 'normal' });
  const [errors, setErrors] = useState<FieldErrors>({}); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const r = maintenanceSchema.safeParse(v);
    if (!r.success) return setErrors(fieldErrors(r.error));
    setErrors({}); setErr(''); setBusy(true);
    try { await api('/maintenance', { method: 'POST', body: r.data }); router.push('/maintenance'); }
    catch (x) { if (x instanceof ApiError && x.details) setErrors(Object.fromEntries(x.details.map((d) => [d.field, d.message]))); setErr(friendly(x)); } finally { setBusy(false); }
  }
  return (
    <Protected>
      <form onSubmit={submit} noValidate className="card mx-auto max-w-lg space-y-3" aria-label="New maintenance request">
        <h1 className="text-xl font-semibold">Report a problem</h1>
        <DataState loading={leases.isLoading} error={leases.error} empty={leases.data?.data.length === 0} emptyText="You need an active lease before you can raise a request.">
          <Field label="Unit" error={errors.unit_id}>{(p) => (<select {...p} className="input" value={v.unit_id} onChange={(e) => setV({ ...v, unit_id: e.target.value })}><option value="">Choose…</option>{leases.data?.data.map((l) => <option key={l.id} value={l.unit_id}>{l.property_name} · {l.unit_number}</option>)}</select>)}</Field>
          <Field label="Title" error={errors.title}>{(p) => <input {...p} className="input" value={v.title} onChange={(e) => setV({ ...v, title: e.target.value })} />}</Field>
          <Field label="Description" error={errors.description}>{(p) => <textarea {...p} rows={4} className="input" value={v.description} onChange={(e) => setV({ ...v, description: e.target.value })} />}</Field>
          <Field label="Priority">{(p) => (<select {...p} className="input" value={v.priority} onChange={(e) => setV({ ...v, priority: e.target.value })}><option value="low">Low</option><option value="normal">Normal</option><option value="high">High</option><option value="urgent">Urgent</option></select>)}</Field>
          {err && <p role="alert" className="text-sm text-red-700">{err}</p>}
          <button className="btn" disabled={busy}>{busy ? 'Submitting…' : 'Submit request'}</button>
        </DataState>
      </form>
    </Protected>
  );
}
