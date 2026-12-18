import type { PublicProfile, SocialLinks } from '@devconnect/shared';
import type { ReactNode } from 'react';
import { displayUrl, formatJoined, formatYearMonth, safeHttpUrl } from '@/lib/profile-format';
import { OwnerEditLink } from './owner-edit-link';

const LINK_LABELS: Record<keyof SocialLinks, string> = {
  github: 'GitHub',
  linkedin: 'LinkedIn',
  x: 'X',
  website: 'Website',
};

/** Links written by users: no ranking credit (nofollow ugc), no access to this page (noopener). */
function ExternalLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="nofollow ugc noopener noreferrer"
      className="underline underline-offset-4 hover:text-accent"
    >
      {children}
    </a>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-3">
      <h2 className="font-mono text-sm tracking-wide text-muted uppercase">{title}</h2>
      {children}
    </section>
  );
}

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
          <div className="min-w-0 space-y-1">
            <h1 className="text-3xl font-semibold tracking-tight break-words">{profile.name}</h1>
            <p className="font-mono text-sm text-muted">@{profile.username}</p>
          </div>
          <OwnerEditLink username={profile.username} />
        </div>
        {profile.headline && <p className="text-lg break-words">{profile.headline}</p>}
        <p className="text-sm text-muted">
          {profile.location && <span className="break-words">{profile.location} · </span>}
          Joined {formatJoined(profile.joinedAt)}
        </p>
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
              <li key={skill.slug} className="rounded-full border border-line px-3 py-1 text-sm">
                {skill.name}
              </li>
            ))}
          </ul>
        </Section>
      )}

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
