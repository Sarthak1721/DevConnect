import type { Metadata } from 'next';
import { DeadEnd } from '@/components/ui/dead-end';

export const metadata: Metadata = { title: 'Page not found' };

/** Our own page for unknown addresses: Next.js' has a <style> element, which our headers refuse. */
export default function NotFound() {
  return (
    <DeadEnd title="Page not found" href="/" link="Go to the start page">
      This line ends here. There’s nothing at this address.
    </DeadEnd>
  );
}
