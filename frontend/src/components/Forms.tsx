'use client';
import { useState } from 'react';
import { api, ApiError, friendly } from '@/lib/api';
import { applicationSchema, fieldErrors, inquirySchema, type FieldErrors } from '@/lib/schemas';
import { Field } from './ui';

function useSubmit<T>(path: string, schema: { safeParse: (x: unknown) => any }, headers?: () => Record<string, string>) {
  const [errors, setErrors] = useState<FieldErrors>({});
  const [status, setStatus] = useState<{ kind: 'idle' | 'busy' | 'ok' | 'error'; msg?: string }>({ kind: 'idle' });
  async function submit(values: Record<string, unknown>) {
    const r = schema.safeParse(values);
    if (!r.success) { setErrors(fieldErrors(r.error)); setStatus({ kind: 'idle' }); return; }
    setErrors({}); setStatus({ kind: 'busy' });
    try { await api<T>(path, { method: 'POST', body: r.data, headers: headers?.() }); setStatus({ kind: 'ok' }); }
    catch (e) {
      if (e instanceof ApiError && e.details) setErrors(Object.fromEntries(e.details.map((d) => [d.field, d.message])));
      setStatus({ kind: 'error', msg: friendly(e) });
    }
  }
  return { errors, status, submit };
}
const Status = ({ s, ok }: { s: { kind: string; msg?: string }; ok: string }) => (
  <>{s.kind === 'ok' && <p role="status" className="text-sm text-green-700">{ok}</p>}{s.kind === 'error' && <p role="alert" className="text-sm text-red-700">{s.msg}</p>}</>
);

export function InquiryForm({ listingId }: { listingId: string }) {
  const [message, setMessage] = useState('');
  const { errors, status, submit } = useSubmit(`/listings/${listingId}/inquiries`, inquirySchema);
  return (
    <form className="card space-y-3" noValidate onSubmit={(e) => { e.preventDefault(); submit({ message }); }} aria-label="Send inquiry">
      <h3 className="font-semibold">Ask a question</h3>
      <Field label="Message" error={errors.message}>{(p) => <textarea {...p} className="input" rows={3} value={message} onChange={(e) => setMessage(e.target.value)} />}</Field>
      <button className="btn" disabled={status.kind === 'busy'}>Send inquiry</button><Status s={status} ok="Inquiry sent." />
    </form>
  );
}

export function ApplyForm({ listingId }: { listingId: string }) {
  const [v, setV] = useState({ desired_start: '', term_months: '11', monthly_income: '' });
  // One Idempotency-Key per form instance: a double-click or network retry replays the same application instead of creating a second one.
  const [key] = useState(() => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `app-${Date.now()}-${Math.random().toString(36).slice(2)}`));
  const { errors, status, submit } = useSubmit(`/listings/${listingId}/applications`, applicationSchema, () => ({ 'Idempotency-Key': key }));
  const set = (k: string) => (e: { target: { value: string } }) => setV((s) => ({ ...s, [k]: e.target.value }));
  return (
    <form className="card space-y-3" noValidate aria-label="Apply to rent" onSubmit={(e) => { e.preventDefault(); submit(v.monthly_income === '' ? { desired_start: v.desired_start, term_months: v.term_months } : v); }}>
      <h3 className="font-semibold">Apply to rent</h3>
      <Field label="Desired start date" error={errors.desired_start}>{(p) => <input {...p} type="date" className="input" value={v.desired_start} onChange={set('desired_start')} />}</Field>
      <Field label="Lease term (months)" error={errors.term_months}>{(p) => <input {...p} type="number" className="input" value={v.term_months} onChange={set('term_months')} />}</Field>
      <Field label="Monthly income (optional)" error={errors.monthly_income}>{(p) => <input {...p} type="number" className="input" value={v.monthly_income} onChange={set('monthly_income')} />}</Field>
      <button className="btn" disabled={status.kind === 'busy' || status.kind === 'ok'}>Submit application</button>
      <Status s={status} ok="Application submitted. The property team will review it; approval does not start a tenancy until the lease is signed and activated." />
    </form>
  );
}

export function VisitForm({ listingId }: { listingId: string }) {
  const [at, setAt] = useState('');
  const [state, setState] = useState<{ kind: string; msg?: string }>({ kind: 'idle' });
  async function go(e: React.FormEvent) {
    e.preventDefault();
    if (!at) return setState({ kind: 'error', msg: 'Choose a date and time' });
    setState({ kind: 'busy' });
    try { await api(`/listings/${listingId}/visits`, { method: 'POST', body: { scheduled_at: new Date(at).toISOString() } }); setState({ kind: 'ok' }); }
    catch (err) { setState({ kind: 'error', msg: friendly(err) }); }
  }
  return (
    <form className="card space-y-3" onSubmit={go} aria-label="Book a visit">
      <h3 className="font-semibold">Book a site visit</h3>
      <Field label="Date and time">{(p) => <input {...p} type="datetime-local" className="input" value={at} onChange={(e) => setAt(e.target.value)} />}</Field>
      <button className="btn" disabled={state.kind === 'busy'}>Request visit</button><Status s={state} ok="Visit requested." />
    </form>
  );
}
