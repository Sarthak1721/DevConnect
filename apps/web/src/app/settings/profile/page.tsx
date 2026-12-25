import type { Metadata } from 'next';
import Link from 'next/link';
import { ProfileEditorGate } from '@/components/profile-editor/profile-editor-gate';
import { SiteNav } from '@/components/ui/site-nav';

export const metadata: Metadata = { title: 'Edit profile' };

/** Private: the static shell is the same for everyone; the editor loads in the browser. */
export default function EditProfilePage() {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-8 px-6 py-16">
      <SiteNav feed />
      <h1 className="text-3xl font-semibold tracking-tight">Edit profile</h1>
      <Link
        href="/settings/account"
        className="self-start font-medium underline underline-offset-4"
      >
        Account settings
      </Link>
      <ProfileEditorGate />
    </main>
  );
}
