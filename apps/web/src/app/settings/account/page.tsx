import type { Metadata } from 'next';
import Link from 'next/link';
import { AccountSettings } from '@/components/account/account-settings';
import { ACCOUNT_SECTIONS } from '@/components/account/sections';
import { linkClass } from '@/components/ui/button';
import { Page } from '@/components/ui/page';
import { OnThisPage } from '@/components/ui/page-section';

export const metadata: Metadata = {
  title: 'Account settings',
  robots: { index: false },
};

/** Private: the static shell is the same for everyone; the forms load in the browser. */
export default function AccountSettingsPage() {
  return (
    <Page aside={<OnThisPage sections={Object.values(ACCOUNT_SECTIONS)} />}>
      <h1 className="mb-3.5 text-title">Account settings</h1>
      <p className="mb-8.5 text-muted">
        Only you see this. What others see is on another page:{' '}
        <Link href="/settings/profile" className={`${linkClass} text-ink`}>
          Edit profile
        </Link>
      </p>
      <AccountSettings />
    </Page>
  );
}
