import type { Page } from '@playwright/test';
import { apiOf, type Person, unique } from './people.ts';

/** Two people with something on every page, for the tests that open all of them. */
export type World = { ada: Person; bob: Person; postId: string; word: string };

export async function makeWorld(
  newPerson: (firstName?: string) => Promise<Person>,
): Promise<World> {
  const [ada, bob] = await Promise.all([newPerson('Ada'), newPerson('Bob')]);
  const word = unique();
  await apiOf(ada).updateProfile({
    headline: 'Builds small tools',
    location: 'Pune',
    bio: 'I write about databases.',
    portfolioUrl: 'https://example.com',
    socialLinks: { github: 'https://github.com/ada-example' },
    experience: [{ title: 'Developer', company: 'Example', startDate: '2022-03', endDate: null }],
    education: [{ school: 'Pune University', degree: 'BSc', startYear: 2018, endYear: 2021 }],
  });
  await apiOf(ada).setSkills(['TypeScript', 'PostgreSQL']);
  const longLine = 'const answer = await somebody.thinks.about(everything, forAsLong, asItTakes);';
  const { id: postId } = await apiOf(ada).createPost(
    `About ${word}, with \`inline code\` and a long line:\n\`\`\`ts\n${longLine}\n\`\`\``,
  );
  const { id: commentId } = await apiOf(bob).comment(postId, 'I like it.');
  await apiOf(ada).comment(postId, 'Thank you.', commentId);
  await apiOf(bob).follow(ada);
  await apiOf(ada).follow(bob);
  return { ada, bob, postId, word };
}

export type SitePage = {
  path: string;
  title: string;
  heading: string;
  /** What is there once the page has loaded everything. */
  ready: (page: Page) => ReturnType<Page['getByText']>;
};

const byText = (text: string | RegExp) => (page: Page) => page.getByText(text).first();
const byRole =
  (...role: Parameters<Page['getByRole']>) =>
  (page: Page) =>
    page.getByRole(...role).first();

/** What everybody can open. */
export function publicPages({ ada, postId, word }: World): SitePage[] {
  const profile = `/u/${ada.username}`;
  const names = `${ada.name} (@${ada.username})`;
  const nothing = unique();
  return [
    {
      path: '/',
      title: 'DevConnect: a home for developers to show their work',
      heading: 'A home for developers to show their work',
      ready: byRole('link', { name: 'Read the latest posts' }),
    },
    {
      path: '/explore',
      title: 'Latest posts · DevConnect',
      heading: 'Latest posts',
      ready: byRole('heading', { name: 'From everyone' }),
    },
    {
      path: '/search',
      title: 'Search · DevConnect',
      heading: 'Search',
      ready: byText('For example:'),
    },
    {
      path: `/search?q=${word}`,
      title: `${word} · Search · DevConnect`,
      heading: 'Search',
      ready: byText("1 post shown. That's all."),
    },
    {
      path: `/search?q=${ada.username}&type=people`,
      title: `${ada.username} · Search · DevConnect`,
      heading: 'Search',
      ready: byText("1 person shown. That's all."),
    },
    {
      path: `/search?q=${nothing}`,
      title: `${nothing} · Search · DevConnect`,
      heading: 'Search',
      ready: byText('No posts found.'),
    },
    {
      path: `/p/${postId}`,
      title: `${ada.name} on DevConnect`,
      heading: `Post by ${ada.name}`,
      ready: byText('I like it.'),
    },
    {
      path: profile,
      title: `${names} · DevConnect`,
      heading: ada.name,
      ready: byRole('heading', { name: 'Posts', exact: true }),
    },
    {
      path: `${profile}/followers`,
      title: `Followers of ${names} · DevConnect`,
      heading: `Followers of ${ada.name}`,
      ready: byRole('article'),
    },
    {
      path: `${profile}/following`,
      title: `Followed by ${names} · DevConnect`,
      heading: `Followed by ${ada.name}`,
      ready: byRole('article'),
    },
    {
      path: '/nothing-here',
      title: 'Page not found · DevConnect',
      heading: 'Page not found',
      ready: byText('There’s nothing at this address.'),
    },
    {
      path: `/u/${unique()}`,
      title: 'Developer not found · DevConnect',
      heading: 'No developer with this username',
      ready: byText('Check the address, or the name may have changed.'),
    },
    {
      path: '/p/00000000-0000-7000-8000-000000000000',
      title: 'Post not found · DevConnect',
      heading: "This post doesn't exist",
      ready: byText('It may have been deleted, or the address is wrong.'),
    },
  ];
}

/** What only makes sense signed out. */
export const signedOutPages: SitePage[] = [
  {
    path: '/login',
    title: 'Sign in · DevConnect',
    heading: 'Sign in',
    ready: byRole('button', { name: 'Sign in' }),
  },
  {
    path: '/register',
    title: 'Create an account · DevConnect',
    heading: 'Create your account',
    ready: byRole('button', { name: 'Create account' }),
  },
];

/** What asks for an account. */
export const signedInPages: SitePage[] = [
  {
    path: '/feed',
    title: 'Your feed · DevConnect',
    heading: 'Your feed',
    ready: byRole('heading', { level: 2 }),
  },
  {
    path: '/settings/profile',
    title: 'Edit profile · DevConnect',
    heading: 'Edit profile',
    ready: byRole('button', { name: 'Link GitHub account' }),
  },
  {
    path: '/settings/account',
    title: 'Account settings · DevConnect',
    heading: 'Account settings',
    ready: byRole('button', { name: 'Delete my account' }),
  },
];
