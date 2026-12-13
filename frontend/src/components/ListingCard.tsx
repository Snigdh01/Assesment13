import Link from 'next/link';
import { inr } from '@/lib/format';
import type { Listing } from '@/lib/types';
export default function ListingCard({ l }: { l: Listing }) {
  return (
    <article className="card">
      <h3 className="font-semibold"><Link className="text-indigo-700 hover:underline" href={`/listings/${l.id}`}>{l.title}</Link></h3>
      <p className="text-sm text-slate-600">{l.property_name} · {l.address_line}, {l.city}</p>
      <p className="mt-2 text-lg font-semibold">{inr(l.asking_rent)}<span className="text-sm font-normal text-slate-500"> / month</span></p>
      <p className="text-sm text-slate-600">{l.bedrooms} bed · {l.bathrooms} bath{l.area_sqft ? ` · ${l.area_sqft} sq ft` : ''}</p>
      {l.distance_km !== undefined && <p className="text-sm text-slate-500">{l.distance_km} km away</p>}
    </article>
  );
}
