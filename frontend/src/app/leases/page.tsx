'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { DataState, Protected, StatusBadge } from '@/components/ui';
import { api, friendly } from '@/lib/api';
import { day, inr } from '@/lib/format';
import type { Lease } from '@/lib/types';

export default function LeaseDashboard() {
  const qc = useQueryClient();
  const [status, setStatus] = useState('');
  const [msg, setMsg] = useState('');
  const [confirm, setConfirm] = useState<string | null>(null);
  const leases = useQuery({ queryKey: ['leases', status], queryFn: () => api<Lease[]>(`/leases?pageSize=50${status ? `&status=${status}` : ''}`) });
  const act = useMutation({
    mutationFn: ({ id, action, body }: { id: string; action: string; body?: unknown }) => api(`/leases/${id}/${action}`, { method: 'POST', body }),
    onSuccess: (_r, v) => { setMsg(`Done: ${v.action.replace(/-/g, ' ')}.`); setConfirm(null); qc.invalidateQueries({ queryKey: ['leases'] }); },
    onError: (e) => { setMsg(friendly(e)); setConfirm(null); },
  });
  const totals = (leases.data?.data ?? []).reduce((a, l) => ({ active: a.active + (l.status === 'active' ? 1 : 0), overdue: a.overdue + l.overdue_count, pending: a.pending + (l.status === 'pending_signature' ? 1 : 0) }), { active: 0, overdue: 0, pending: 0 });
  return (
    <Protected roles={['broker', 'owner', 'admin']}>
      <div className="space-y-4">
        <h1 className="text-2xl font-semibold">Lease dashboard</h1>
        <div className="grid grid-cols-3 gap-3 text-center"><div className="card"><p className="text-2xl font-semibold">{totals.active}</p><p className="text-sm text-slate-500">Active</p></div>
          <div className="card"><p className="text-2xl font-semibold">{totals.pending}</p><p className="text-sm text-slate-500">Awaiting signature</p></div>
          <div className="card"><p className="text-2xl font-semibold text-red-700">{totals.overdue}</p><p className="text-sm text-slate-500">Overdue instalments</p></div></div>
        <label className="block text-sm">Status filter <select className="input w-48" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">All</option><option value="draft">Draft</option><option value="pending_signature">Pending signature</option><option value="active">Active</option><option value="terminated">Terminated</option><option value="expired">Expired</option></select></label>
        {msg && <p role="status" className="rounded bg-slate-100 p-2 text-sm">{msg}</p>}
        <DataState loading={leases.isLoading} error={leases.error} empty={leases.data?.data.length === 0} emptyText="No leases yet. Approve an application to create one.">
          <div className="overflow-x-auto"><table className="card w-full text-left text-sm"><caption className="sr-only">Leases</caption>
            <thead><tr><th scope="col">Tenant</th><th scope="col">Unit</th><th scope="col">Term</th><th scope="col">Rent</th><th scope="col">Status</th><th scope="col">Overdue</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>{leases.data?.data.map((l) => (<tr key={l.id} className="border-t"><td>{l.tenant_name}</td><td>{l.property_name} · {l.unit_number}</td><td>{day(l.start_date)} → {day(l.end_date)}</td><td>{inr(l.monthly_rent)}</td><td><StatusBadge value={l.status} /></td>
              <td>{l.overdue_count > 0 ? <StatusBadge value="overdue" /> : '—'}</td>
              <td className="space-x-2">
                {l.status === 'draft' && <button className="btn" onClick={() => act.mutate({ id: l.id, action: 'send-for-signature' })}>Send for signature (sandbox)</button>}
                {l.status === 'pending_signature' && <button className="btn" onClick={() => act.mutate({ id: l.id, action: 'activate' })}>Activate</button>}
                {['draft', 'pending_signature'].includes(l.status) && <button className="btn btn-secondary" onClick={() => act.mutate({ id: l.id, action: 'cancel' })}>Cancel</button>}
                {l.status === 'active' && <button className="btn btn-secondary" onClick={() => act.mutate({ id: l.id, action: 'renew', body: { term_months: 12 } })}>Renew 12 mo</button>}
                {l.status === 'active' && (confirm === l.id
                  ? <><button className="btn btn-danger" onClick={() => act.mutate({ id: l.id, action: 'terminate' })}>Confirm terminate</button><button className="btn btn-secondary" onClick={() => setConfirm(null)}>Keep</button></>
                  : <button className="btn btn-danger" onClick={() => setConfirm(l.id)}>Terminate</button>)}
              </td></tr>))}</tbody></table></div>
        </DataState>
        <p className="text-xs text-slate-500">Signature and payments run against sandbox providers; no legally binding signature or real money is involved.</p>
      </div>
    </Protected>
  );
}
