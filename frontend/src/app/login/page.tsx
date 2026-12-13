'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Field } from '@/components/ui';
import { friendly } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { fieldErrors, loginSchema, type FieldErrors } from '@/lib/schemas';

export default function LoginPage() {
  const { login } = useAuth(); const router = useRouter();
  const [v, setV] = useState({ email: '', password: '' }); const [errors, setErrors] = useState<FieldErrors>({}); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const r = loginSchema.safeParse(v);
    if (!r.success) return setErrors(fieldErrors(r.error));
    setErrors({}); setErr(''); setBusy(true);
    try { await login(r.data.email, r.data.password); router.push('/search'); } catch (x) { setErr(friendly(x)); } finally { setBusy(false); }
  }
  return (
    <form onSubmit={submit} noValidate className="card mx-auto max-w-sm space-y-3" aria-label="Sign in">
      <h1 className="text-xl font-semibold">Sign in</h1>
      <Field label="Email" error={errors.email}>{(p) => <input {...p} type="email" autoComplete="email" className="input" value={v.email} onChange={(e) => setV({ ...v, email: e.target.value })} />}</Field>
      <Field label="Password" error={errors.password}>{(p) => <input {...p} type="password" autoComplete="current-password" className="input" value={v.password} onChange={(e) => setV({ ...v, password: e.target.value })} />}</Field>
      {err && <p role="alert" className="text-sm text-red-700">{err}</p>}
      <button className="btn w-full" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
    </form>
  );
}
