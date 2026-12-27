import type { EducationEntry, PublicProfile, SocialLinks } from '@devconnect/shared';
import type { CSSProperties, ReactNode } from 'react';
import { Avatar } from '@/components/ui/avatar';
import { Chip } from '@/components/ui/chip';
import { careerEntries, layoutCareer, monthsOf } from '@/lib/career';
import { hueOf } from '@/lib/hues';
import {
  displayUrl,
  formatJoined,
  formatYearMonth,
  longestWord,
  safeHttpUrl,
} from '@/lib/profile-format';
import { searchHref } from '@/lib/search-address';
import { siteAddress } from '@/lib/site-address';
import { FollowControls, FollowCounts, ProfileFollow } from '../follows/profile-follow-bar';
import { CareerGraph } from './career-graph';
import { GithubSection } from './github-section';
import { AsideList, CareerListItem, ExternalLink } from './parts';
import { PrintButton } from './print-button';

const LINK_LABELS: Record<keyof SocialLinks, string> = {
  github: 'GitHub',
  linkedin: 'LinkedIn',
  x: 'X',
  website: 'Website',
};

function educationTime({ startYear, endYear }: EducationEntry): string {
  return startYear === endYear ? `${startYear}` : `${startYear} to ${endYear ?? 'today'}`;
}

/**
 * The public profile, on the screen and as a CV on paper (the print: classes). Everything here is user text,
 * rendered as text: React escapes it, nothing is inserted as HTML, and links pass safeHttpUrl() before they
 * become clickable.
 */
export function ProfileView({
  profile,
  today,
  posts,
}: {
  profile: PublicProfile;
  /** In months (lib/career.ts): where the career's main line ends. */
  today: number;
  /** The Posts section, in a boundary of its own. */
  posts: ReactNode;
}) {
  const { github, skills, experience, education } = profile;
  const pushes = (github?.repositories ?? []).flatMap(({ pushedOn }) =>
    pushedOn ? [monthsOf(pushedOn)] : [],
  );
  const career = layoutCareer(careerEntries(profile, today), today, { pushes });
  const hueOfEntry = new Map(career?.branches.map(({ id, hue }) => [id, hue]));
  const hasAside = skills.length > 0 || experience.length > 0 || education.length > 0;

  return (
    <article>
      <Header profile={profile} />

      {career && (
        <div className="hidden break-inside-avoid pt-11 min-[780px]:block print:block print:pt-5 print:[zoom:0.9]">
          <CareerGraph career={career} />
        </div>
      )}

      {/* The aside comes after the projects on a phone, beside projects and posts on a wide page, and first on
          paper. */}
      <div
        className={`flex flex-col gap-10 pt-10 sm:pt-13 print:gap-3.5 print:pt-4 ${
          hasAside
            ? 'min-[62.75rem]:grid min-[62.75rem]:grid-cols-[minmax(0,1fr)_16.25rem] min-[62.75rem]:gap-x-18 min-[62.75rem]:grid-rows-[auto_1fr] min-[62.75rem]:gap-y-11.5 print:flex!'
            : 'max-w-[836px]'
        }`}
      >
        {github && <GithubSection github={github} />}
        {hasAside && (
          <div
            className={`flex max-w-[480px] flex-col gap-9 min-[62.75rem]:col-start-2 min-[62.75rem]:row-start-1 print:-order-1 print:max-w-none print:gap-3.5 ${
              github ? 'min-[62.75rem]:row-end-3' : ''
            } ${
              // On paper both lists beside each other, so that a CV fits on one page.
              experience.length > 0 && education.length > 0
                ? 'print:grid print:grid-cols-2 print:gap-x-8'
                : ''
            }`}
          >
            {skills.length > 0 && (
              <section className="print:col-span-full">
                <h2 className="mb-3.5 break-after-avoid text-sub print:mb-1.5 print:text-[14pt]">
                  Skills
                </h2>
                <ul className="flex flex-wrap gap-2 print:gap-x-1.5 print:gap-y-0">
                  {skills.map((skill) => (
                    <li key={skill.slug} className="max-w-full print:not-last:after:content-[',']">
                      {/* The people who have this skill. */}
                      <Chip href={searchHref({ q: skill.name, type: 'people' })}>{skill.name}</Chip>
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {experience.length > 0 && (
              <AsideList title="Experience">
                {experience.map((entry, index) => (
                  <CareerListItem
                    key={index}
                    hue={hueOfEntry.get(`experience-${index}`)}
                    title={entry.title}
                    place={entry.company}
                    time={`${formatYearMonth(entry.startDate)} to ${
                      entry.endDate ? formatYearMonth(entry.endDate) : 'today'
                    }`}
                    description={entry.description}
                  />
                ))}
              </AsideList>
            )}
            {education.length > 0 && (
              <AsideList title="Education">
                {education.map((entry, index) => (
                  <CareerListItem
                    key={index}
                    hue={hueOfEntry.get(`education-${index}`)}
                    title={entry.degree}
                    place={entry.school}
                    time={educationTime(entry)}
                  />
                ))}
              </AsideList>
            )}
          </div>
        )}
        <div className="min-w-0 print:hidden">{posts}</div>
      </div>
    </article>
  );
}

function Header({ profile }: { profile: PublicProfile }) {
  const { username, name } = profile;
  const portfolio = safeHttpUrl(profile.portfolioUrl);
  const links = (Object.keys(LINK_LABELS) as (keyof SocialLinks)[]).flatMap((key) => {
    const href = safeHttpUrl(profile.socialLinks[key]);
    return href ? [{ key, label: LINK_LABELS[key], href }] : [];
  });
  return (
    <ProfileFollow
      username={username}
      name={name}
      counts={{
        followerCount: profile.followerCount,
        followingCount: profile.followingCount,
        postCount: profile.postCount,
      }}
    >
      <header
        data-hue={hueOf(username)}
        className="flex flex-wrap items-start gap-x-8 gap-y-5 print:block"
      >
        <div className="[--node:84px] sm:[--node:132px]">
          <Avatar person={profile} photo={132} />
        </div>
        {/* On a phone a row of its own, below the circle. */}
        <div className="@container flex min-w-0 flex-[1_1_100%] flex-col gap-3.5 sm:flex-[1_1_560px] print:gap-1.5">
          {/* As large as its longest word allows: 0.62 em is the width of a letter at this weight, so a word is
              never broken in the middle. */}
          <h1
            style={{ '--letters': longestWord(name) } as CSSProperties}
            className="text-[length:clamp(1.75rem,calc(100cqi/(var(--letters)*0.62)),var(--text-name))] leading-[0.95] tracking-[-0.045em] print:text-[30pt]"
          >
            {name}
          </h1>
          <p className="hidden print:block">
            {displayUrl(siteAddress())}/u/{username}
          </p>
          {profile.headline && (
            <p className="text-lead font-medium wrap-anywhere">{profile.headline}</p>
          )}
          {profile.bio && (
            <p className="max-w-[36em] text-post wrap-anywhere whitespace-pre-line text-muted">
              {profile.bio}
            </p>
          )}
          <ul className="flex flex-wrap gap-x-5.5 gap-y-2 text-muted *:min-w-0 *:wrap-anywhere print:gap-y-0.5">
            <li>@{username}</li>
            {profile.location && <li>{profile.location}</li>}
            {portfolio && (
              <li>
                <ExternalLink href={portfolio} className={HUE_LINK}>
                  {displayUrl(portfolio)}
                </ExternalLink>
              </li>
            )}
            {links.map((link) => (
              <li key={link.key}>
                <ExternalLink href={link.href} className={HUE_LINK}>
                  {link.label}
                </ExternalLink>
              </li>
            ))}
            <FollowCounts />
            <li className="print:hidden">Joined {formatJoined(profile.joinedAt)}</li>
          </ul>
        </div>
        <FollowControls>
          <PrintButton />
        </FollowControls>
      </header>
    </ProfileFollow>
  );
}

const HUE_LINK = 'text-ink decoration-hue decoration-3!';
