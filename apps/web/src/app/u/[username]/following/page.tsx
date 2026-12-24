import type { Metadata } from 'next';
import { FollowListPage, followListMetadata } from '@/components/follows/follow-list-page';

/** /u/<username>/following (components/follows/follow-list-page.tsx). */
export default function FollowingPage({ params }: PageProps<'/u/[username]/following'>) {
  return <FollowListPage kind="following" params={params} />;
}

export function generateMetadata({
  params,
}: PageProps<'/u/[username]/following'>): Promise<Metadata> {
  return followListMetadata('following', params);
}
