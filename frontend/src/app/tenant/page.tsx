'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useRef, useState } from 'react';
import { DataState, Protected, StatusBadge } from '@/components/ui';
import { api, friendly } from '@/lib/api';
import { day, inr } from '@/lib/format';
import type { Application, Lease, RentRow } from '@/lib/types';

function Rent({ lease }: { lease: Lease }) {
  const qc = useQueryClient();
  const rows = useQuery({ queryKey: ['rent', lease.id], queryFn: () => api<RentRow[]>(`/leases/${lease.id}/rent-schedule`), enabled: lease.status === 'active' });
  const [msg, setMsg] = useState('');
  // keep one idempotency key per instalment until it succeeds, so a retry after a timeout can never create a second charge
  const keys = useRef<Record<string, string>>({});
  const pay = useMutation({
    mutationFn: (r: RentRow) => { keys.current[r.id] ??= crypto.randomUUID(); return api('/payments/intents', { method: 'POST', headers: { 'Idempotency-Key': keys.current[r.id] }, body: { kind: 'rent', lease_id: lease.id, rent_schedule_id: r.id, amount: r.amount_due - r.paid_amount } }); },
    onSuccess: () => { setMsg('Sandbox payment started. The instalment updates when the (sandbox) provider confirms by webhook.'); qc.invalidateQueries({ queryKey: ['rent', lease.id] }); },
    onError: (e) => setMsg(friendly(e)),
  });
  return (
    <DataState loading={rows.isLoading} error={rows.error} empty={rows.data?.data.length === 0}>
      <table className="w-full text-left text-sm"><caption className="sr-only">Rent schedule</caption>
        <thead><tr><th scope="col">Due</th><th scope="col">Amount</th><th scope="col">Paid</th><th scope="col">Status</th><th scope="col"><span className="sr-only">Pay</span></th></tr></thead>
        <tbody>{rows.data?.data.map((r) => (<tr key={r.id} className="border-t"><td>{day(r.due_date)}</td><td>{inr(r.amount_due)}</td><td>{inr(r.paid_amount)}</td><td><StatusBadge value={r.status} /></td>
          <td>{['pending', 'partial', 'overdue'].includes(r.status) && <button className="btn btn-secondary" disabled={pay.isPending} onClick={() => pay.mutate(r)}>Pay (sandbox)</button>}</td></tr>))}</tbody></table>
      {msg && <p role="status" className="mt-2 text-sm">{msg}</p>}
    </DataState>
  );
}

export default function TenantPortal() {
  const leases = useQuery({ queryKey: ['my-leases'], queryFn: () => api<Lease[]>('/leases?pageSize=20') });
  const apps = useQuery({ queryKey: ['my-apps'], queryFn: () => api<Application[]>('/applications?pageSize=20') });
  return (
    <Protected roles={['prospective_tenant', 'active_tenant']}>
      <div className="space-y-6">
        <h1 className="text-2xl font-semibold">My tenancy</h1>
        <section aria-labelledby="apps-h" className="space-y-2"><h2 id="apps-h" className="text-lg font-semibold">My applications</h2>
          <DataState loading={apps.isLoading} error={apps.error} empty={apps.data?.data.length === 0} emptyText="No applications yet. Find a home from Search.">
            <ul className="space-y-2">{apps.data?.data.map((a) => <li key={a.id} className="card flex justify-between"><span>Unit {a.unit_number} · from {day(a.desired_start)} · {a.term_months} mo</span><StatusBadge value={a.status} /></li>)}</ul></DataState></section>
        <section aria-labelledby="lease-h" className="space-y-2"><h2 id="lease-h" className="text-lg font-semibold">My leases</h2>
          <DataState loading={leases.isLoading} error={leases.error} empty={leases.data?.data.length === 0} emptyText="You have no leases yet.">
            {leases.data?.data.map((l) => (<article key={l.id} className="card space-y-2"><div className="flex items-center justify-between"><h3 className="font-semibold">{l.property_name} · {l.unit_number}</h3><StatusBadge value={l.status} /></div>
              <p className="text-sm text-slate-600">{day(l.start_date)} → {day(l.end_date)} · {inr(l.monthly_rent)}/month · deposit {inr(l.deposit_amount)}</p>
              {l.status === 'pending_signature' && <p className="text-sm text-amber-800">Awaiting e-signature (sandbox) before the lease can be activated.</p>}
              {l.status === 'active' && <Rent lease={l} />}</article>))}</DataState></section>
        <p className="text-sm"><Link className="text-indigo-700 underline" href="/maintenance/new">Report a maintenance problem</Link></p>
      </div>
    </Protected>
  );
}
