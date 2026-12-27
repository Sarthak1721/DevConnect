import type { PublicGithub } from '@devconnect/shared';
import { Icon } from '@/components/ui/icons';
import { formatNumber } from '@/lib/format-number';
import { hueOf } from '@/lib/hues';
import { formatUtcDay, safeHttpUrl } from '@/lib/profile-format';
import { ExternalLink } from './parts';

type Repository = PublicGithub['repositories'][number];

/**
 * The projects of a public profile: the repositories of the verified GitHub account (Phase 5). "Verified"
 * because GitHub itself told us, during the link, which account approved DevConnect; the free-text GitHub link
 * in the header is the user's own claim and carries no label.
 *
 * The API already chose and ordered the repositories (at most 6: featured first, then non-fork,
 * non-archived by stars and last push). Dates are UTC days formatted as strings, so the server
 * render shows the same text in every time zone. No images: nothing here loads from GitHub.
 */
export function GithubSection({ github }: { github: PublicGithub }) {
  const profileHref = safeHttpUrl(github.profileUrl);
  return (
    <section>
      <div className="mb-4.5 flex break-after-avoid flex-wrap items-baseline justify-between gap-x-4 gap-y-1.5 print:mb-1">
        <h2 className="text-heading print:text-[14pt]">Projects</h2>
        <p className="flex flex-wrap items-center gap-x-1.5 text-small text-muted">
          <Icon name="check" size={18} />
          <span>Verified via GitHub,</span>
          {profileHref ? (
            <ExternalLink href={profileHref}>{`@${github.login}`}</ExternalLink>
          ) : (
            <span>@{github.login}</span>
          )}
          {github.lastSyncedAt && (
            <span>as of {formatUtcDay(github.lastSyncedAt.slice(0, 10))}</span>
          )}
        </p>
      </div>

      {github.repositories.length === 0 ? (
        <p className="text-muted">No public repositories to show yet.</p>
      ) : (
        <ul className="grid gap-2.5 print:gap-1.5">
          {github.repositories.map((repository) => (
            <ProjectRow key={repository.htmlUrl} repository={repository} />
          ))}
        </ul>
      )}
    </section>
  );
}

/** One project. The whole row leads to GitHub; its dot has the colour of its language. */
export function ProjectRow({ repository }: { repository: Repository }) {
  const { name, description, language, stars, forks, pushedOn } = repository;
  const href = safeHttpUrl(repository.htmlUrl);
  const facts = [language, `${formatNumber(stars)} ${stars === 1 ? 'star' : 'stars'}`].filter(
    Boolean,
  );
  const more = [
    forks > 0 && `${formatNumber(forks)} ${forks === 1 ? 'fork' : 'forks'}`,
    pushedOn && `last push ${formatUtcDay(pushedOn)}`,
  ].filter(Boolean);
  return (
    <li className="relative grid break-inside-avoid grid-cols-[auto_minmax(0,1fr)] items-baseline gap-x-3.5 gap-y-1 rounded-2xl bg-surface p-4 *:col-start-2 sm:grid-cols-[auto_minmax(0,1fr)_auto] sm:px-5.5 sm:py-4.5 print:bg-transparent print:p-0">
      <span
        aria-hidden="true"
        data-hue={language ? hueOf(language) : undefined}
        className={`col-start-1! size-3 rounded-full ${language ? 'bg-hue' : 'bg-edge'}`}
      />
      <h3 className="row-start-1 text-person tracking-normal">
        {href ? (
          // The link's empty ::before covers the row (the address on paper is its ::after).
          <ExternalLink
            href={href}
            className="font-extrabold! no-underline! before:absolute before:inset-0 before:rounded-2xl hover:underline!"
          >
            {name}
          </ExternalLink>
        ) : (
          name
        )}
      </h3>
      {description && <p className="wrap-anywhere text-muted sm:col-end-4">{description}</p>}
      <p className="text-small text-muted sm:col-start-3! sm:row-start-1">{facts.join(', ')}</p>
      {more.length > 0 && (
        <p className="text-small text-muted sm:col-end-4 print:hidden">{more.join(', ')}</p>
      )}
    </li>
  );
}
