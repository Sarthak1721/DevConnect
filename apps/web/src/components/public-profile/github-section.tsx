import type { PublicGithub } from '@devconnect/shared';
import { formatUtcDay, safeHttpUrl } from '@/lib/profile-format';
import { ExternalLink, Section } from './parts';

/**
 * The verified GitHub part of a public profile (Phase 5). "Verified" because GitHub itself told
 * us, during the link, which account approved DevConnect; the free-text GitHub link in the header
 * is the user's own claim and carries no label.
 *
 * The API already chose and ordered the repositories (at most 6: featured first, then non-fork,
 * non-archived by stars and last push). Dates are UTC days formatted as strings, so the server
 * render shows the same text in every time zone. No images: nothing here loads from GitHub.
 */
export function GithubSection({ github }: { github: PublicGithub }) {
  const profileHref = safeHttpUrl(github.profileUrl);
  return (
    <Section title="GitHub">
      <p className="text-sm">
        <span className="rounded-full border border-success px-2 py-0.5 text-xs font-medium text-success">
          Verified via GitHub
        </span>{' '}
        {profileHref ? (
          <ExternalLink href={profileHref}>@{github.login}</ExternalLink>
        ) : (
          <span>@{github.login}</span>
        )}
        {github.lastSyncedAt && (
          <span className="text-muted">
            {' '}
            · repositories as of {formatUtcDay(github.lastSyncedAt.slice(0, 10))}
          </span>
        )}
      </p>

      {github.repositories.length === 0 ? (
        <p className="text-sm text-muted">No public repositories to show yet.</p>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2">
          {github.repositories.map((repo) => {
            const href = safeHttpUrl(repo.htmlUrl);
            const facts = [
              repo.language,
              `${repo.stars} ${repo.stars === 1 ? 'star' : 'stars'}`,
              `${repo.forks} ${repo.forks === 1 ? 'fork' : 'forks'}`,
              repo.pushedOn && `last push ${formatUtcDay(repo.pushedOn)}`,
            ].filter(Boolean);
            return (
              <li
                key={repo.htmlUrl}
                className="min-w-0 space-y-1 rounded-lg border border-line p-4"
              >
                <p className="font-medium break-words">
                  {href ? <ExternalLink href={href}>{repo.name}</ExternalLink> : repo.name}
                </p>
                {repo.description && (
                  <p className="text-sm leading-relaxed break-words">{repo.description}</p>
                )}
                <p className="text-xs text-muted">{facts.join(' · ')}</p>
              </li>
            );
          })}
        </ul>
      )}
    </Section>
  );
}
