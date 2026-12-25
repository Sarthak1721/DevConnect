import type { Metadata } from 'next';
import Link from 'next/link';
import { SiteNav } from '@/components/ui/site-nav';

export const metadata: Metadata = { title: 'Page not found' };

/** Our own page for unknown addresses: Next.js' has a <style> element, which our headers refuse. */
export default function NotFound() {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-8 px-6 py-16">
      <SiteNav />
      <div className="space-y-4">
        <h1 className="text-3xl font-semibold tracking-tight">Page not found</h1>
        <p className="text-muted">There’s nothing at this address.</p>
        <Link href="/" className="font-medium underline underline-offset-4">
          Go to the home page
        </Link>
      </div>
    </main>
  );
}
