'use client';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import ListingCard from '@/components/ListingCard';
import SearchFilters, { type Filters } from '@/components/SearchFilters';
import { DataState } from '@/components/ui';
import { api } from '@/lib/api';
import type { Listing } from '@/lib/types';

export default function SearchPage() {
  const [filters, setFilters] = useState<Filters>({ sort: 'newest' });
  const [page, setPage] = useState(1);
  const [geo, setGeo] = useState<{ lat: number; lng: number } | null>(null);
  const [geoError, setGeoError] = useState('');
  const qs = new URLSearchParams({ ...Object.fromEntries(Object.entries(filters).map(([k, v]) => [k, String(v)])), page: String(page), pageSize: '9' }).toString();
  const list = useQuery({ queryKey: ['listings', qs, geo], queryFn: () => geo
    ? api<Listing[]>(`/search/nearby?lat=${geo.lat}&lng=${geo.lng}&radiusKm=10`).then((r) => ({ data: r.data, meta: undefined, raw: r.raw }))
    : api<Listing[]>(`/listings?${qs}`, { auth: false }) });
  function nearMe() {
    setGeoError('');
    if (!navigator.geolocation) return setGeoError('Location is not supported by this browser.');
    navigator.geolocation.getCurrentPosition((p) => setGeo({ lat: p.coords.latitude, lng: p.coords.longitude }), () => setGeoError('Location permission denied.'));
  }
  const rows = list.data?.data ?? [];
  const meta = list.data?.meta;
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold">Find a home</h1>
      <SearchFilters onSearch={(f) => { setGeo(null); setPage(1); setFilters(f); }} />
      <div className="flex items-center gap-3">
        <button className="btn btn-secondary" onClick={nearMe}>Use my location (10 km)</button>
        {geo && <button className="btn btn-secondary" onClick={() => setGeo(null)}>Clear location</button>}
        {geoError && <p role="alert" className="text-sm text-red-700">{geoError}</p>}
      </div>
      <DataState loading={list.isLoading} error={list.error} empty={rows.length === 0} emptyText="No listings match your filters.">
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{rows.map((l) => <li key={l.id}><ListingCard l={l} /></li>)}</ul>
        {meta && meta.totalPages > 1 && (
          <div className="flex items-center gap-3"><button className="btn btn-secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button>
            <span className="text-sm">Page {meta.page} of {meta.totalPages}</span><button className="btn btn-secondary" disabled={page >= meta.totalPages} onClick={() => setPage(page + 1)}>Next</button></div>)}
      </DataState>
    </div>
  );
}
