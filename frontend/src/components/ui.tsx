'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useId, type ReactNode } from 'react';
import { useAuth } from '@/lib/auth';
import type { Role } from '@/lib/types';

export function Field({ label, error, children }: { label: string; error?: string; children: (p: { id: string; 'aria-invalid': boolean; 'aria-describedby'?: string }) => ReactNode }) {
  const id = useId();
  const eid = `${id}-err`;
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="block text-sm font-medium text-slate-700">{label}</label>
      {children({ id, 'aria-invalid': !!error, 'aria-describedby': error ? eid : undefined })}
      {error && <p id={eid} role="alert" className="text-sm text-red-600">{error}</p>}
    </div>
  );
}

export function DataState({ loading, error, empty, emptyText = 'Nothing to show yet.', children }: { loading?: boolean; error?: unknown; empty?: boolean; emptyText?: string; children: ReactNode }) {
  if (loading) return <p role="status" className="py-6 text-center text-sm text-slate-500">Loading…</p>;
  if (error) return <p role="alert" className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error instanceof Error ? error.message : 'Something went wrong'}</p>;
  if (empty) return <p className="py-6 text-center text-sm text-slate-500">{emptyText}</p>;
  return <>{children}</>;
}

const tone: Record<string, string> = {
  active: 'bg-green-100 text-green-800', paid: 'bg-green-100 text-green-800', approved: 'bg-green-100 text-green-800', resolved: 'bg-green-100 text-green-800', closed: 'bg-slate-200 text-slate-700',
  overdue: 'bg-red-100 text-red-800', rejected: 'bg-red-100 text-red-800', urgent: 'bg-red-100 text-red-800', terminated: 'bg-red-100 text-red-800',
  pending_signature: 'bg-amber-100 text-amber-800', partial: 'bg-amber-100 text-amber-800', high: 'bg-amber-100 text-amber-800',
};
export const StatusBadge = ({ value }: { value: string }) => (
  <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${tone[value] ?? 'bg-slate-100 text-slate-700'}`}>{value.replace(/_/g, ' ')}</span>
);

// UX guard only — the API enforces authorization on every request regardless.
export function Protected({ roles, children }: { roles?: Role[]; children: ReactNode }) {
  const { user, ready } = useAuth();
  const router = useRouter();
  useEffect(() => { if (ready && !user) router.replace('/login'); }, [ready, user, router]);
  if (!ready) return <p role="status" className="p-6 text-sm text-slate-500">Loading…</p>;
  if (!user) return null;
  if (roles && !roles.includes(user.role)) return <p role="alert" className="p-6 text-sm text-red-700">Your role ({user.role.replace(/_/g, ' ')}) cannot access this page.</p>;
  return <>{children}</>;
}

export function Nav() {
  const { user, logout } = useAuth();
  const link = 'rounded px-2 py-1 text-sm text-slate-700 hover:bg-slate-100 focus-visible:ring-2 focus-visible:ring-indigo-500';
  return (
    <header className="border-b bg-white">
      <nav aria-label="Main" className="mx-auto flex max-w-6xl flex-wrap items-center gap-2 px-4 py-3">
        <Link href="/search" className="mr-4 text-lg font-semibold text-indigo-700">PropertySphere</Link>
        <Link className={link} href="/search">Search</Link>
        {user && ['owner', 'admin'].includes(user.role) && <Link className={link} href="/owner">Owner portal</Link>}
        {user && ['broker', 'owner', 'admin'].includes(user.role) && <Link className={link} href="/broker">Broker CRM</Link>}
        {user && ['broker', 'owner', 'admin'].includes(user.role) && <Link className={link} href="/leases">Leases</Link>}
        {user && ['prospective_tenant', 'active_tenant'].includes(user.role) && <Link className={link} href="/tenant">My tenancy</Link>}
        {user && <Link className={link} href="/maintenance">Maintenance</Link>}
        <span className="ml-auto flex items-center gap-2 text-sm">
          {user ? (<><span className="text-slate-600">{user.name} · {user.role.replace(/_/g, ' ')}</span><button className="btn btn-secondary" onClick={() => logout()}>Sign out</button></>)
            : (<><Link className={link} href="/login">Sign in</Link><Link className="btn" href="/register">Register</Link></>)}
        </span>
      </nav>
    </header>
  );
}
