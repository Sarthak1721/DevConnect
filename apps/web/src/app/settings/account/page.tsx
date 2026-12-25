import type { Metadata } from 'next';
import Link from 'next/link';
import { AccountSettings } from '@/components/account/account-settings';
import { SiteNav } from '@/components/ui/site-nav';

export const metadata: Metadata = {
  title: 'Account settings',
  robots: { index: false },
};

/** Private: the static shell is the same for everyone; the forms load in the browser. */
export default function AccountSettingsPage() {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-8 px-6 py-16">
      <SiteNav feed />
      <h1 className="text-3xl font-semibold tracking-tight">Account settings</h1>
      <Link
        href="/settings/profile"
        className="self-start font-medium underline underline-offset-4"
      >
        Edit profile
      </Link>
      <AccountSettings />
    </main>
  );
}
