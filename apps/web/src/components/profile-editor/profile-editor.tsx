'use client';

import type { AuthUser } from '@devconnect/shared';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { fetchOwnProfile, queryKeys } from '@/lib/profile-api';
import { AboutSection } from './about-section';
import { BasicsSection } from './basics-section';
import { EducationSection } from './education-section';
import { ExperienceSection } from './experience-section';
import { GithubSection } from './github-section';
import { LinksSection } from './links-section';
import { PhotoSection } from './photo-section';
import { SkillsSection } from './skills-section';

/**
 * The profile editor: loads the caller's profile once (TanStack Query), then hands it to seven
 * independent sections (eight with GitHub, which loads its own status). Each section starts from
 * these values and saves only its own fields.
 */
export function ProfileEditor({ user }: { user: AuthUser }) {
  const profile = useQuery({
    queryKey: queryKeys.ownProfile(user.id),
    queryFn: ({ signal }) => fetchOwnProfile(signal),
  });

  if (profile.isPending) {
    return (
      <p role="status" className="font-mono text-sm text-muted">
        Loading your profile…
      </p>
    );
  }
  if (profile.isError) {
    return (
      <div role="alert" className="space-y-3 rounded-lg border border-danger p-6">
        <p>Your profile couldn&apos;t be loaded. {profile.error.message}</p>
        <button
          type="button"
          onClick={() => void profile.refetch()}
          className="rounded-md border border-line px-4 py-2 text-sm font-medium hover:bg-canvas focus-visible:outline-2 focus-visible:outline-accent"
        >
          Try again
        </button>
      </div>
    );
  }

  const props = { userId: user.id, profile: profile.data };
  return (
    <div className="space-y-8">
      <p className="text-sm text-muted">
        Everything here is public. See it as others do:{' '}
        <Link
          href={`/u/${user.username}`}
          className="font-medium text-ink underline underline-offset-4"
        >
          /u/{user.username}
        </Link>
      </p>
      <PhotoSection {...props} />
      <BasicsSection {...props} />
      <AboutSection {...props} />
      <LinksSection {...props} />
      <GithubSection userId={user.id} />
      <ExperienceSection {...props} />
      <EducationSection {...props} />
      <SkillsSection {...props} />
    </div>
  );
}
