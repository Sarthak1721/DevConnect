import type { Metadata } from 'next';
import { ProfileEditorGate } from '@/components/profile-editor/profile-editor-gate';
import { PROFILE_SECTIONS } from '@/components/profile-editor/sections';
import { Page } from '@/components/ui/page';
import { OnThisPage } from '@/components/ui/page-section';

export const metadata: Metadata = { title: 'Edit profile' };

/** Private: the static shell is the same for everyone; the editor loads in the browser. */
export default function EditProfilePage() {
  return (
    <Page aside={<OnThisPage sections={PROFILE_SECTIONS} />}>
      <h1 className="mb-3.5 text-title">Edit profile</h1>
      <ProfileEditorGate />
    </Page>
  );
}
