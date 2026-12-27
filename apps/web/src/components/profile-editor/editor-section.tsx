import type { ReactNode, Ref } from 'react';
import { PageSection } from '@/components/ui/page-section';
import { PROFILE_SECTIONS, type ProfileSectionId } from './sections';

/** One part of the profile editor (sections.ts), with its heading. */
export function EditorSection({
  id,
  ...section
}: {
  id: ProfileSectionId;
  description?: ReactNode;
  headingRef?: Ref<HTMLHeadingElement>;
  children: ReactNode;
}) {
  const info = PROFILE_SECTIONS.find((candidate) => candidate.id === id) ?? PROFILE_SECTIONS[0];
  return <PageSection section={info} last={info === PROFILE_SECTIONS.at(-1)} {...section} />;
}
