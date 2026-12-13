'use client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { AuthProvider } from '@/lib/auth';
import { Nav } from './ui';
export default function Providers({ children }: { children: ReactNode }) {
  const [qc] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: 1, staleTime: 15_000, refetchOnWindowFocus: false } } }));
  return <QueryClientProvider client={qc}><AuthProvider><Nav /><main className="mx-auto max-w-6xl p-4">{children}</main></AuthProvider></QueryClientProvider>;
}
