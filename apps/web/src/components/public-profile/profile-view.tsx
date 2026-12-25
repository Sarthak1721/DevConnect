import type { PublicProfile, SocialLinks } from '@devconnect/shared';
import Link from 'next/link';
import { Avatar } from '@/components/ui/avatar';
import { displayUrl, formatJoined, formatYearMonth, safeHttpUrl } from '@/lib/profile-format';
import { searchHref } from '@/lib/search-address';
import { ProfileFollowBar } from '../follows/profile-follow-bar';
import { GithubSection } from './github-section';
import { OwnerEditLink } from './owner-edit-link';
import { ExternalLink, Section } from './parts';

const LINK_LABELS: Record<keyof SocialLinks, string> = {
  github: 'GitHub',
  linkedin: 'LinkedIn',
  x: 'X',
  website: 'Website',
};

/**
 * The public profile. Everything here is user text, rendered as text: React escapes it, nothing
 * is inserted as HTML, and links pass safeHttpUrl() before they become clickable.
 */
export function ProfileView({ profile }: { profile: PublicProfile }) {
  const portfolio = safeHttpUrl(profile.portfolioUrl);
  const links = (Object.keys(LINK_LABELS) as (keyof SocialLinks)[]).flatMap((key) => {
    const href = safeHttpUrl(profile.socialLinks[key]);
    return href ? [{ key, label: LINK_LABELS[key], href }] : [];
  });

  return (
    <article className="space-y-10">
      <header className="space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex min-w-0 flex-wrap items-center gap-4">
            <Avatar person={profile} size={96} />
            <div className="min-w-0 space-y-1">
              <h1 className="text-3xl font-semibold tracking-tight break-words">{profile.name}</h1>
              <p className="font-mono text-sm text-muted">@{profile.username}</p>
            </div>
          </div>
          <OwnerEditLink username={profile.username} />
        </div>
        {profile.headline && <p className="text-lg break-words">{profile.headline}</p>}
        <p className="text-sm text-muted">
          {profile.location && <span className="break-words">{profile.location} · </span>}
          Joined {formatJoined(profile.joinedAt)}
        </p>
        <ProfileFollowBar
          username={profile.username}
          name={profile.name}
          counts={{
            followerCount: profile.followerCount,
            followingCount: profile.followingCount,
            postCount: profile.postCount,
          }}
        />
        {(portfolio || links.length > 0) && (
          <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
            {portfolio && (
              <li>
                <ExternalLink href={portfolio}>{displayUrl(portfolio)}</ExternalLink>
              </li>
            )}
            {links.map((link) => (
              <li key={link.key}>
                <ExternalLink href={link.href}>{link.label}</ExternalLink>
              </li>
            ))}
          </ul>
        )}
      </header>

      {profile.bio && (
        <Section title="About">
          <p className="leading-relaxed break-words whitespace-pre-line">{profile.bio}</p>
        </Section>
      )}

      {profile.skills.length > 0 && (
        <Section title="Skills">
          <ul className="flex flex-wrap gap-2">
            {profile.skills.map((skill) => (
              <li key={skill.slug}>
                {/* The people who have this skill. */}
                <Link
                  href={searchHref({ q: skill.name, type: 'people' })}
                  className="inline-block rounded-full border border-line px-3 py-1 text-sm break-words hover:bg-surface focus-visible:outline-2 focus-visible:outline-accent"
                >
                  {skill.name}
                </Link>
              </li>
            ))}
          </ul>
        </Section>
      )}

      {profile.github && <GithubSection github={profile.github} />}

      {profile.experience.length > 0 && (
        <Section title="Experience">
          <ol className="space-y-5">
            {profile.experience.map((entry, index) => (
              <li key={index} className="space-y-1">
                <p className="font-medium break-words">
                  {entry.title} · {entry.company}
                </p>
                <p className="text-sm text-muted">
                  {formatYearMonth(entry.startDate)} –{' '}
                  {entry.endDate ? formatYearMonth(entry.endDate) : 'Present'}
                </p>
                {entry.description && (
                  <p className="text-sm leading-relaxed break-words whitespace-pre-line">
                    {entry.description}
                  </p>
                )}
              </li>
            ))}
          </ol>
        </Section>
      )}

      {profile.education.length > 0 && (
        <Section title="Education">
          <ol className="space-y-4">
            {profile.education.map((entry, index) => (
              <li key={index} className="space-y-1">
                <p className="font-medium break-words">{entry.school}</p>
                <p className="text-sm text-muted">
                  <span className="break-words">{entry.degree}</span> · {entry.startYear} –{' '}
                  {entry.endYear ?? 'Present'}
                </p>
              </li>
            ))}
          </ol>
        </Section>
      )}
    </article>
  );
}
