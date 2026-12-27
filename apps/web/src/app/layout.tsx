import type { Metadata, Viewport } from 'next';
import { SessionRestorer } from '@/components/auth/session-restorer';
import { PageChanges } from '@/components/ui/page-changes';
import { SiteFooter } from '@/components/ui/site-footer';
import { SiteHeader } from '@/components/ui/site-header';
import { SkipLink } from '@/components/ui/skip-link';
import { siteAddress } from '@/lib/site-address';
import { START_SCRIPT } from '@/lib/start-script';
import { latin, latinExt, mono } from './fonts';
import './globals.css';

export const metadata: Metadata = {
  // Makes the addresses of link pictures and canonical links complete.
  metadataBase: new URL(siteAddress()),
  title: { default: 'DevConnect', template: '%s · DevConnect' },
  description:
    'A home for developers: your profile, your GitHub projects and a feed of what you are building.',
};

/** The browser's own bars: `canvas` in app/tokens.css. */
export const viewport: Viewport = {
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#ffffff' },
    { media: '(prefers-color-scheme: dark)', color: '#0b0b0c' },
  ],
};

export default function RootLayout({ children }: LayoutProps<'/'>) {
  return (
    // suppressHydrationWarning: the script below writes two attributes on this element before React arrives.
    <html
      lang="en"
      className={`${latin.variable} ${latinExt.variable} ${mono.variable} h-full antialiased`}
      suppressHydrationWarning
    >
      <head>
        <script>{START_SCRIPT}</script>
      </head>
      <body className="flex min-h-full flex-col">
        {/* Turns the refresh cookie back into a session on every page load (lib/session.ts). */}
        <SessionRestorer />
        <PageChanges />
        <SkipLink />
        <SiteHeader />
        {/* One for all pages: Next.js keeps pages that were left in the document, hidden, so an id on each
            <main> would exist several times. */}
        <div id="content" className="flex flex-1 flex-col outline-none">
          {children}
        </div>
        <SiteFooter />
      </body>
    </html>
  );
}
