import type { SectionInfo } from '@/components/ui/page-section';

export const ACCOUNT_SECTIONS = {
  password: { id: 'change-password', title: 'Change password', hue: 'blue' },
  deletion: { id: 'delete-account', title: 'Delete account', hue: 'danger' },
} as const satisfies Record<string, SectionInfo>;
