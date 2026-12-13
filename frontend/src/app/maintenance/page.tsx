'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';
import { DataState, Protected, StatusBadge } from '@/components/ui';
import { api, friendly } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { day } from '@/lib/format';
import type { Maintenance } from '@/lib/types';

const next: Record<string, string[]> = { assigned: ['in_progress'], in_progress: ['resolved'], resolved: ['closed'], open: ['cancelled'] };
export default function MaintenanceList() {
  const { user } = useAuth(); const qc = useQueryClient(); const [msg, setMsg] = useState('');
  const q = useQuery({ queryKey: ['maintenance'], queryFn: () => api<Maintenance[]>('/maintenance?pageSize=50') });
  const move = useMutation({ mutationFn: ({ id, status }: { id: string; status: string }) => api(`/maintenance/${id}/status`, { method: 'POST', body: { status } }), onSuccess: () => qc.invalidateQueries({ queryKey: ['maintenance'] }), onError: (e) => setMsg(friendly(e)) });
  return (
    <Protected>
      <div className="space-y-4">
        <div className="flex items-center justify-between"><h1 className="text-2xl font-semibold">Maintenance requests</h1>
          {user && ['active_tenant', 'prospective_tenant', 'owner', 'broker'].includes(user.role) && <Link className="btn" href="/maintenance/new">New request</Link>}</div>
        {msg && <p role="alert" className="text-sm text-red-700">{msg}</p>}
        <DataState loading={q.isLoading} error={q.error} empty={q.data?.data.length === 0} emptyText="No maintenance requests.">
          <ul className="space-y-2">{q.data?.data.map((m) => (<li key={m.id} className="card flex items-start justify-between gap-3"><div><p className="font-medium">{m.title} <span className="text-sm font-normal text-slate-500">· unit {m.unit_number} · {day(m.created_at)}</span></p><p className="text-sm text-slate-700">{m.description}</p></div>
            <div className="flex items-center gap-2"><StatusBadge value={m.priority} /><StatusBadge value={m.status} />{(next[m.status] ?? []).map((s) => <button key={s} className="btn btn-secondary" disabled={move.isPending} onClick={() => move.mutate({ id: m.id, status: s })}>{s.replace(/_/g, ' ')}</button>)}</div></li>))}</ul>
        </DataState>
      </div>
    </Protected>
  );
}
