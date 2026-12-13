'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Field } from '@/components/ui';
import { api, friendly } from '@/lib/api';
import { fieldErrors, registerSchema, type FieldErrors } from '@/lib/schemas';

export default function RegisterPage() {
  const router = useRouter();
  const [v, setV] = useState({ name: '', email: '', password: '', role: 'prospective_tenant' }); const [errors, setErrors] = useState<FieldErrors>({}); const [err, setErr] = useState('');
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const r = registerSchema.safeParse(v);
    if (!r.success) return setErrors(fieldErrors(r.error));
    setErrors({}); setErr('');
    try { await api('/auth/register', { method: 'POST', body: r.data, auth: false }); router.push('/login'); } catch (x) { setErr(friendly(x)); }
  }
  return (
    <form onSubmit={submit} noValidate className="card mx-auto max-w-sm space-y-3" aria-label="Register">
      <h1 className="text-xl font-semibold">Create an account</h1>
      <Field label="Name" error={errors.name}>{(p) => <input {...p} className="input" value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} />}</Field>
      <Field label="Email" error={errors.email}>{(p) => <input {...p} type="email" className="input" value={v.email} onChange={(e) => setV({ ...v, email: e.target.value })} />}</Field>
      <Field label="Password" error={errors.password}>{(p) => <input {...p} type="password" autoComplete="new-password" className="input" value={v.password} onChange={(e) => setV({ ...v, password: e.target.value })} />}</Field>
      <Field label="I am a">{(p) => (<select {...p} className="input" value={v.role} onChange={(e) => setV({ ...v, role: e.target.value })}><option value="prospective_tenant">Prospective tenant</option><option value="owner">Property owner</option><option value="broker">Broker</option></select>)}</Field>
      {err && <p role="alert" className="text-sm text-red-700">{err}</p>}
      <button className="btn w-full">Register</button>
    </form>
  );
}
