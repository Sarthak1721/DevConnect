import type { Metadata } from 'next';
import { FollowListPage, followListMetadata } from '@/components/follows/follow-list-page';

/** /u/<username>/followers (components/follows/follow-list-page.tsx). */
export default function FollowersPage({ params }: PageProps<'/u/[username]/followers'>) {
  return <FollowListPage kind="followers" params={params} />;
}

export function generateMetadata({
  params,
}: PageProps<'/u/[username]/followers'>): Promise<Metadata> {
  return followListMetadata('followers', params);
}
