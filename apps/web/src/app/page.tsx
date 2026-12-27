import type { Metadata } from 'next';
import { AccountDeletedNotice } from '@/components/account/account-deleted-notice';
import { HomeActions } from '@/components/home-actions';
import { PostContent } from '@/components/posts/post-content';
import { CareerGraph } from '@/components/public-profile/career-graph';
import { ProjectRow } from '@/components/public-profile/github-section';
import { CareerListItem } from '@/components/public-profile/parts';
import { Band } from '@/components/start/band';
import { HeroLines } from '@/components/start/lines';
import { Stop } from '@/components/start/stop';
import {
  EXAMPLE_CAREER,
  EXAMPLE_CAREER_LIST,
  EXAMPLE_POST,
  EXAMPLE_PROJECTS,
} from '@/lib/start-examples';

export const metadata: Metadata = {
  title: { absolute: 'DevConnect: a home for developers to show their work' },
  alternates: { canonical: '/' },
};

/**
 * The start page, the same static HTML for everyone (docs/design/drawings/start.html). Its five lines are
 * phases of this project: they run down the page, and each ends at the section it stands for.
 */
export default function StartPage() {
  return (
    <main className="flex-1">
      {/* The lines come from far right: cut off at the side, but not below, where the next piece goes on. */}
      <section className="overflow-x-clip">
        <div className="relative mx-auto max-w-7xl min-[56.25rem]:min-h-[790px]">
          <div className="relative z-1 max-w-[712px] px-4 pt-6.5 sm:px-8 min-[56.25rem]:pt-13.5 min-[56.25rem]:pr-0 min-[56.25rem]:pl-14">
            <AccountDeletedNotice />
            <div className="flex max-w-150 flex-col items-start gap-6.5">
              <h1 className="max-w-[7.2em] min-[56.25rem]:max-w-[6.8em] text-name leading-[0.93]! tracking-[-0.045em]">
                A home for developers to show their work
              </h1>
              <p className="max-w-[23em] text-lead leading-[1.4]">
                A profile with your real GitHub projects, and a feed of what you are building.
              </p>
              <HomeActions />
            </div>
          </div>
          <HeroLines />
        </div>
      </section>

      <Stop
        line={4}
        title="Your career as branches"
        text="Studies, jobs and projects on one map. It is clear at a glance what happened when."
      >
        {EXAMPLE_CAREER && (
          <div className="hidden min-[56.25rem]:block">
            <CareerGraph career={EXAMPLE_CAREER} />
          </div>
        )}
        <ol className="grid gap-3.5 min-[56.25rem]:sr-only">
          {EXAMPLE_CAREER_LIST.map(({ id, ...entry }) => (
            <CareerListItem key={id} {...entry} />
          ))}
        </ol>
      </Stop>

      <Stop
        line={3}
        title="Projects, checked with GitHub"
        text="Link your account. DevConnect shows your own repositories and says that they are really yours."
      >
        <ul className="grid gap-2.5">
          {EXAMPLE_PROJECTS.map((repository) => (
            <ProjectRow key={repository.name} repository={repository} />
          ))}
        </ul>
      </Stop>

      <Stop
        line={2}
        title="Posts with real code"
        text="Short notes about what you built and what went wrong, with code that stays readable."
      >
        <PostContent content={EXAMPLE_POST} />
      </Stop>

      <Band />
    </main>
  );
}
