import { QueryProvider } from '@/components/providers/query-provider';

/** Private pages (the profile editor, later account settings) fetch their data with TanStack Query. */
export default function SettingsLayout({ children }: LayoutProps<'/settings'>) {
  return <QueryProvider>{children}</QueryProvider>;
}
