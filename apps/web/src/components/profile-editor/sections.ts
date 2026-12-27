import type { SectionInfo } from '@/components/ui/page-section';

/** The parts of the profile editor, in their order on the page. Each has the next colour. */
export const PROFILE_SECTIONS = [
  { id: 'photo', title: 'Photo', hue: 'violet' },
  { id: 'basics', title: 'Basics', hue: 'blue' },
  { id: 'about', title: 'About', hue: 'amber' },
  { id: 'links', title: 'Links', hue: 'coral' },
  { id: 'github', title: 'GitHub', hue: 'green' },
  { id: 'experience', title: 'Experience', hue: 'teal' },
  { id: 'education', title: 'Education', hue: 'pink' },
  { id: 'skills', title: 'Skills', hue: 'violet' },
] as const satisfies readonly SectionInfo[];

export type ProfileSectionId = (typeof PROFILE_SECTIONS)[number]['id'];
