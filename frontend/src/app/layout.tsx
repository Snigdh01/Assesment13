import type { Metadata } from 'next';
import './globals.css';
import Providers from '@/components/Providers';
export const metadata: Metadata = { title: 'PropertySphere', description: 'Property listings, rental lifecycle and facility management' };
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (<html lang="en"><body><a href="#content" className="sr-only focus:not-sr-only">Skip to content</a><div id="content"><Providers>{children}</Providers></div></body></html>);
}
