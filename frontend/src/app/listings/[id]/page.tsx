'use client';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { ApplyForm, InquiryForm, VisitForm } from '@/components/Forms';
import { DataState } from '@/components/ui';
import { api } from '@/lib/api';
import { isTenant, useAuth } from '@/lib/auth';
import { day, inr } from '@/lib/format';
import type { Listing } from '@/lib/types';

export default function ListingDetail() {
  const { id } = useParams<{ id: string }>();
  const { user } = useAuth();
  const q = useQuery({ queryKey: ['listing', id], queryFn: () => api<Listing>(`/listings/${id}`, { auth: false }) });
  const l = q.data?.data;
  return (
    <DataState loading={q.isLoading} error={q.error}>
      {l && (
        <div className="grid gap-6 lg:grid-cols-3">
          <section className="space-y-3 lg:col-span-2">
            <h1 className="text-2xl font-semibold">{l.title}</h1>
            <p className="text-slate-600">{l.property_name} · {l.address_line}, {l.city}</p>
            <p className="text-2xl font-semibold">{inr(l.asking_rent)} <span className="text-sm font-normal text-slate-500">/ month</span></p>
            <p>{l.bedrooms} bed · {l.bathrooms} bath{l.area_sqft ? ` · ${l.area_sqft} sq ft` : ''} · Available from {day(l.available_from)}</p>
            {!l.is_available && <p role="alert" className="rounded bg-amber-50 p-2 text-sm text-amber-800">This unit is no longer available.</p>}
            <p className="whitespace-pre-line text-slate-700">{l.description}</p>
          </section>
          <aside className="space-y-4">
            {isTenant(user) && l.is_available ? (<><InquiryForm listingId={l.id} /><VisitForm listingId={l.id} /><ApplyForm listingId={l.id} /></>)
              : user ? <p className="card text-sm">Only tenant accounts can inquire or apply.</p>
              : <p className="card text-sm"><Link className="text-indigo-700 underline" href="/login">Sign in</Link> or <Link className="text-indigo-700 underline" href="/register">register</Link> as a tenant to inquire, book a visit or apply.</p>}
          </aside>
        </div>
      )}
    </DataState>
  );
}
