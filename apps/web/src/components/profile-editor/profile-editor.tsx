'use client';

import type { AuthUser } from '@devconnect/shared';
import { useQuery } from '@tanstack/react-query';
import { Failure } from '@/components/ui/failure';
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
      <p role="status" className="text-muted">
        Loading your profile…
      </p>
    );
  }
  if (profile.isError) {
    return (
      <Failure
        message={`Your profile couldn't be loaded. ${profile.error.message}`}
        onRetry={() => void profile.refetch()}
      />
    );
  }

  const props = { userId: user.id, profile: profile.data };
  return (
    <>
      <PhotoSection {...props} />
      <BasicsSection {...props} />
      <AboutSection {...props} />
      <LinksSection {...props} />
      <GithubSection userId={user.id} />
      <ExperienceSection {...props} />
      <EducationSection {...props} />
      <SkillsSection {...props} />
    </>
  );
}
