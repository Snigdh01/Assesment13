'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { DataState, Protected, StatusBadge } from '@/components/ui';
import { api, friendly } from '@/lib/api';
import { day } from '@/lib/format';
import type { Application, Inquiry, Visit } from '@/lib/types';

type Tab = 'applications' | 'inquiries' | 'visits';
export default function BrokerCrm() {
  const [tab, setTab] = useState<Tab>('applications');
  const qc = useQueryClient();
  const [msg, setMsg] = useState('');
  const apps = useQuery({ queryKey: ['crm-apps'], queryFn: () => api<Application[]>('/applications?pageSize=50'), enabled: tab === 'applications' });
  const inqs = useQuery({ queryKey: ['crm-inq'], queryFn: () => api<Inquiry[]>('/inquiries?pageSize=50'), enabled: tab === 'inquiries' });
  const visits = useQuery({ queryKey: ['crm-vis'], queryFn: () => api<Visit[]>('/visits?pageSize=50'), enabled: tab === 'visits' });
  const review = useMutation({
    mutationFn: ({ id, decision }: { id: string; decision: 'approve' | 'reject' }) => api(`/applications/${id}/review`, { method: 'POST', body: { decision } }),
    onSuccess: (_r, v) => { setMsg(v.decision === 'approve' ? 'Approved: a draft lease was created. Send it for signature from the Leases page.' : 'Application rejected.'); qc.invalidateQueries({ queryKey: ['crm-apps'] }); },
    onError: (e) => setMsg(friendly(e)),
  });
  const setInq = useMutation({ mutationFn: ({ id, status }: { id: string; status: string }) => api(`/inquiries/${id}`, { method: 'PATCH', body: { status } }), onSuccess: () => qc.invalidateQueries({ queryKey: ['crm-inq'] }), onError: (e) => setMsg(friendly(e)) });
  const setVisit = useMutation({ mutationFn: ({ id, status }: { id: string; status: string }) => api(`/visits/${id}`, { method: 'PATCH', body: { status } }), onSuccess: () => qc.invalidateQueries({ queryKey: ['crm-vis'] }), onError: (e) => setMsg(friendly(e)) });
  const tabBtn = (t: Tab, label: string) => <button role="tab" aria-selected={tab === t} className={`btn ${tab === t ? '' : 'btn-secondary'}`} onClick={() => setTab(t)}>{label}</button>;
  return (
    <Protected roles={['broker', 'owner', 'admin']}>
      <div className="space-y-4">
        <h1 className="text-2xl font-semibold">Broker CRM</h1>
        <div role="tablist" className="flex gap-2">{tabBtn('applications', 'Applications')}{tabBtn('inquiries', 'Inquiries')}{tabBtn('visits', 'Site visits')}</div>
        {msg && <p role="status" className="rounded bg-slate-100 p-2 text-sm">{msg}</p>}
        {tab === 'applications' && (
          <DataState loading={apps.isLoading} error={apps.error} empty={apps.data?.data.length === 0} emptyText="No applications yet.">
            <table className="card w-full text-left text-sm"><caption className="sr-only">Applications</caption>
              <thead><tr><th scope="col">Applicant</th><th scope="col">Unit</th><th scope="col">Start</th><th scope="col">Term</th><th scope="col">Status</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
              <tbody>{apps.data?.data.map((a) => (<tr key={a.id} className="border-t"><td>{a.applicant_name}</td><td>{a.unit_number}</td><td>{day(a.desired_start)}</td><td>{a.term_months} mo</td><td><StatusBadge value={a.status} /></td>
                <td className="space-x-2">{a.status === 'submitted' && (<><button className="btn" disabled={review.isPending} onClick={() => review.mutate({ id: a.id, decision: 'approve' })}>Approve</button><button className="btn btn-danger" disabled={review.isPending} onClick={() => review.mutate({ id: a.id, decision: 'reject' })}>Reject</button></>)}</td></tr>))}</tbody></table>
          </DataState>)}
        {tab === 'inquiries' && (
          <DataState loading={inqs.isLoading} error={inqs.error} empty={inqs.data?.data.length === 0} emptyText="No inquiries yet.">
            <ul className="space-y-2">{inqs.data?.data.map((i) => (<li key={i.id} className="card flex items-start justify-between gap-3"><div><p className="font-medium">{i.listing_title} · {i.unit_number}</p><p className="text-sm text-slate-700">{i.message}</p></div>
              <div className="flex items-center gap-2"><StatusBadge value={i.status} />{i.status === 'new' && <button className="btn btn-secondary" onClick={() => setInq.mutate({ id: i.id, status: 'contacted' })}>Mark contacted</button>}</div></li>))}</ul>
          </DataState>)}
        {tab === 'visits' && (
          <DataState loading={visits.isLoading} error={visits.error} empty={visits.data?.data.length === 0} emptyText="No visits scheduled.">
            <ul className="space-y-2">{visits.data?.data.map((v) => (<li key={v.id} className="card flex items-center justify-between"><div><p className="font-medium">{v.listing_title} · {v.unit_number}</p><p className="text-sm">{new Date(v.scheduled_at).toLocaleString('en-IN')}</p></div>
              <div className="flex items-center gap-2"><StatusBadge value={v.status} />{v.status === 'requested' && <button className="btn" onClick={() => setVisit.mutate({ id: v.id, status: 'confirmed' })}>Confirm</button>}</div></li>))}</ul>
          </DataState>)}
      </div>
    </Protected>
  );
}
