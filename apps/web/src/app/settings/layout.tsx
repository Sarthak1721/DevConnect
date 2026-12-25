import { QueryProvider } from '@/components/providers/query-provider';

/** Private pages. The profile editor fetches its data with TanStack Query. */
export default function SettingsLayout({ children }: LayoutProps<'/settings'>) {
  return <QueryProvider>{children}</QueryProvider>;
}
