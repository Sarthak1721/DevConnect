import type { EducationEntry, ExperienceEntry } from '../schema';

// Fictional people and posts for local development: enough to make every screen of the app look
// realistic, small enough to read. Links point at example.com (reserved for documentation), never
// at real accounts.

export const SKILLS = [
  ['TypeScript', 'typescript'],
  ['JavaScript', 'javascript'],
  ['React', 'react'],
  ['Next.js', 'next-js'],
  ['Node.js', 'node-js'],
  ['Express', 'express'],
  ['PostgreSQL', 'postgresql'],
  ['Redis', 'redis'],
  ['Docker', 'docker'],
  ['Kubernetes', 'kubernetes'],
  ['Python', 'python'],
  ['Machine Learning', 'machine-learning'],
  ['Go', 'go'],
  ['Rust', 'rust'],
  ['AWS', 'aws'],
  ['GraphQL', 'graphql'],
  ['Tailwind CSS', 'tailwind-css'],
  ['Embedded C', 'embedded-c'],
] as const;

type SkillSlug = (typeof SKILLS)[number][1];

export type SeedDeveloper = {
  username: string;
  name: string;
  headline: string;
  bio: string;
  location: string;
  skills: SkillSlug[];
  experience?: ExperienceEntry[];
  education?: EducationEntry[];
  /** editedHoursAgo: the post was edited then (shown as "edited"); it must be after hoursAgo. */
  posts: { content: string; hoursAgo: number; editedHoursAgo?: number }[];
};

/**
 * A post close to the 3,000-character limit, to see how long posts look. Paragraphs are repeated
 * until the next one wouldn't fit; dev.ts checks every seed post against postContentSchema.
 */
const LONG_POST = (() => {
  const intro =
    'Postmortem: the night our deploys stopped working. A long one, sorry. Short version: a cache we forgot about.';
  const paragraphs = [
    'At 21:40 the first deploy failed with a timeout while pulling the base image. We retried, it failed again, and the on-call engineer started reading logs from the registry side.',
    'The registry was healthy. The build nodes were not: every one of them was trying to download the same 900 MB layer at once, because a cleanup job had emptied their local cache an hour earlier.',
    'What we changed:\n```yaml\ncleanup:\n  schedule: "0 4 * * *"   # once a night, not hourly\n  keep_recent_layers: 20\n```',
    'Lessons: measure before blaming the network, write down what every scheduled job deletes, and keep one build node warm so that a cold start never hits all of them together.',
  ];
  let text = intro;
  for (let i = 0; ; i += 1) {
    const next = `${text}\n\n${paragraphs[i % paragraphs.length] ?? ''}`;
    if (Array.from(next).length > 2950) return text;
    text = next;
  }
})();

export const DEVELOPERS: SeedDeveloper[] = [
  {
    username: 'aarav-mehta',
    name: 'Aarav Mehta',
    headline: 'Backend engineer · Postgres and Node.js',
    bio: 'I like making slow queries fast and writing about how.',
    location: 'Pune, India',
    skills: ['typescript', 'node-js', 'postgresql', 'redis', 'docker'],
    experience: [
      {
        title: 'Backend Engineer',
        company: 'Example Payments',
        startDate: '2024-07',
        endDate: null,
        description: 'Ledger service and its PostgreSQL schema.',
      },
    ],
    education: [
      {
        school: 'Example Institute of Technology',
        degree: 'BTech, Computer Engineering',
        startYear: 2020,
        endYear: 2024,
      },
    ],
    posts: [
      {
        content:
          'TIL: Postgres does not index foreign key columns for you. Deleting one row from a parent table scanned 2 million child rows until I added the index.',
        hoursAgo: 3,
      },
      {
        content:
          'Switched our feed from OFFSET to keyset pagination. Page 500 no longer reads 10,000 rows first.',
        hoursAgo: 40,
      },
      {
        content:
          'The whole trick of keyset pagination, in one query. The row comparison lets the index start right after the last post you saw:\n```sql\nSELECT id, content, created_at\n  FROM posts\n WHERE (created_at, id) < ($1, $2)\n ORDER BY created_at DESC, id DESC\n LIMIT 21;\n```\nThe id breaks ties, so two posts from the same millisecond never get skipped. (Edited: the LIMIT is 21, one extra row tells you whether there is a next page.)',
        hoursAgo: 26,
        editedHoursAgo: 25,
      },
    ],
  },
  {
    username: 'priya-nair',
    name: 'Priya Nair',
    headline: 'Frontend developer · React, Next.js, accessibility',
    bio: 'Building interfaces that work with a keyboard and a screen reader, not just a mouse.',
    location: 'Bengaluru, India',
    skills: ['react', 'next-js', 'typescript', 'tailwind-css'],
    posts: [
      {
        content:
          'Reminder: a button that is a div with an onClick is not a button. Use <button> and you get keyboard support for free.',
        hoursAgo: 6,
      },
      {
        content:
          'A scrollable `<pre>` needs `tabIndex={0}`, or keyboard users can never scroll it sideways. Then check it with `Tab` and the arrow keys.',
        hoursAgo: 9,
      },
      {
        content:
          'React Server Components cut our profile page JavaScript by half. Write-up coming this weekend.',
        hoursAgo: 70,
      },
    ],
  },
  {
    username: 'diego-alvarez',
    name: 'Diego Alvarez',
    headline: 'Platform engineer · Kubernetes and Go',
    bio: 'Infrastructure that nobody has to think about.',
    location: 'Madrid, Spain',
    skills: ['go', 'kubernetes', 'docker', 'aws'],
    posts: [
      {
        content:
          'Our container images went from 1.2 GB to 38 MB with a multi-stage build and a distroless base image.',
        hoursAgo: 12,
      },
      {
        content:
          'Retries without a deadline are just a slower outage. What we use now:\n```ts\nasync function withRetry<T>(run: () => Promise<T>, attempts = 3): Promise<T> {\n  for (let i = 1; ; i += 1) {\n    try {\n      return await run();\n    } catch (error) {\n      if (i >= attempts) throw error;\n      await new Promise((resolve) => setTimeout(resolve, 2 ** i * 100));\n    }\n  }\n}\n```\nExponential backoff, a fixed number of attempts, and the last error surfaces unchanged.',
        hoursAgo: 34,
      },
      { content: LONG_POST, hoursAgo: 80 },
    ],
  },
  {
    username: 'mei-lin',
    name: 'Mei Lin',
    headline: 'ML engineer · Python, model serving',
    bio: 'Shipping models is 10% training and 90% everything around it.',
    location: 'Singapore',
    skills: ['python', 'machine-learning', 'docker', 'aws'],
    posts: [
      {
        content:
          'Benchmarking three model servers this week. Running the same load test on each and writing down p50 and p95, not just averages.',
        hoursAgo: 20,
      },
      {
        content:
          'Hot take: most ML bugs are data bugs. Validate your inputs at the boundary, exactly like an API does.',
        hoursAgo: 96,
      },
    ],
  },
  {
    username: 'kwame-mensah',
    name: 'Kwame Mensah',
    headline: 'Full-stack developer · open source maintainer',
    bio: 'Maintaining a small GraphQL library in my spare time.',
    location: 'Accra, Ghana',
    skills: ['graphql', 'typescript', 'node-js', 'react'],
    posts: [
      {
        content:
          'Released v2 of my GraphQL helper library. Biggest change: errors now carry a machine-readable code.',
        hoursAgo: 30,
      },
    ],
  },
  {
    username: 'sofia-rossi',
    name: 'Sofia Rossi',
    headline: 'Systems programmer · Rust',
    bio: 'Rewriting things in Rust, but only when it is worth it.',
    location: 'Milan, Italy',
    skills: ['rust', 'go', 'docker'],
    posts: [
      {
        content:
          'Wrote a tiny log parser in Rust. Running it on 4 GB of logs takes 9 seconds; the Python version took 3 minutes.',
        hoursAgo: 50,
      },
    ],
  },
  {
    username: 'ishaan-kulkarni',
    name: 'Ishaan Kulkarni',
    headline: 'Student · embedded systems and robotics',
    bio: 'Final-year engineering student. Robots, microcontrollers and the occasional web app.',
    location: 'Pune, India',
    skills: ['embedded-c', 'python', 'machine-learning'],
    education: [
      {
        school: 'Example College of Engineering',
        degree: 'BTech, Electronics',
        startYear: 2023,
        endYear: null,
      },
    ],
    posts: [
      {
        content:
          'Got my line-following robot running on a microcontroller with 2 KB of RAM. Every byte counts.',
        hoursAgo: 8,
      },
      {
        content:
          'Looking for feedback on my first REST API. Is returning 200 with an error message in the body a bad idea? (I think it is.)',
        hoursAgo: 120,
      },
    ],
  },
  {
    username: 'hannah-becker',
    name: 'Hannah Becker',
    headline: 'Security engineer · web application security',
    bio: 'Breaking things so attackers cannot.',
    location: 'Berlin, Germany',
    skills: ['javascript', 'python', 'aws', 'node-js'],
    posts: [
      {
        content:
          'Please stop storing JWTs in localStorage. Any script injected into the page can read it.',
        hoursAgo: 15,
      },
      {
        content:
          'Rotating refresh tokens with reuse detection: if an old token shows up again, revoke the whole session family.',
        hoursAgo: 60,
      },
    ],
  },
];

/** Who follows whom, by username. */
export const FOLLOWS: [follower: string, followee: string][] = [
  ['aarav-mehta', 'priya-nair'],
  ['aarav-mehta', 'hannah-becker'],
  ['aarav-mehta', 'diego-alvarez'],
  ['priya-nair', 'aarav-mehta'],
  ['priya-nair', 'kwame-mensah'],
  ['diego-alvarez', 'sofia-rossi'],
  ['diego-alvarez', 'aarav-mehta'],
  ['mei-lin', 'aarav-mehta'],
  ['mei-lin', 'ishaan-kulkarni'],
  ['kwame-mensah', 'priya-nair'],
  ['kwame-mensah', 'aarav-mehta'],
  ['sofia-rossi', 'diego-alvarez'],
  ['ishaan-kulkarni', 'aarav-mehta'],
  ['ishaan-kulkarni', 'mei-lin'],
  ['ishaan-kulkarni', 'hannah-becker'],
  ['ishaan-kulkarni', 'priya-nair'],
  ['hannah-becker', 'aarav-mehta'],
];

/**
 * Conversations: a top-level comment on someone's post (identified by author and post index),
 * optionally followed by replies.
 */
export const CONVERSATIONS: {
  post: [author: string, index: number];
  comment: [author: string, content: string];
  replies?: [author: string, content: string][];
}[] = [
  {
    post: ['aarav-mehta', 0],
    comment: ['ishaan-kulkarni', 'How did you find out which query was slow?'],
    replies: [
      [
        'aarav-mehta',
        'EXPLAIN (ANALYZE, BUFFERS). It showed a sequential scan on the child table.',
      ],
    ],
  },
  {
    post: ['hannah-becker', 0],
    comment: ['priya-nair', 'Where should the access token live instead?'],
    replies: [
      [
        'hannah-becker',
        'In memory. The refresh token goes in an HttpOnly cookie that scripts cannot read.',
      ],
      [
        'aarav-mehta',
        'That is exactly what we did. Page reloads call /auth/refresh to get a new access token.',
      ],
    ],
  },
  {
    post: ['ishaan-kulkarni', 1],
    comment: ['kwame-mensah', 'Yes, use the HTTP status. Clients and monitoring both rely on it.'],
  },
  {
    post: ['diego-alvarez', 0],
    comment: [
      'mei-lin',
      'Distroless helped us too. Debugging got harder though: no shell in the image.',
    ],
  },
  // Phase 7: a comment with a code block (rendered like a post), and a longer thread.
  {
    post: ['aarav-mehta', 0],
    comment: [
      'kwame-mensah',
      'We found ours the same way. The line that gave it away:\n\n```\nSeq Scan on line_items  (rows=2400000)\n  Filter: (order_id = 42)\n```\n\nAn index on `order_id` fixed it.',
    ],
  },
  {
    post: ['priya-nair', 0],
    comment: ['sofia-rossi', 'Is a div with role="button" and tabIndex={0} enough, then?'],
    replies: [
      ['priya-nair', 'Not quite: you also have to handle Enter and Space yourself.'],
      ['mei-lin', 'And it still does not submit a form. <button> does all of that for free.'],
      ['sofia-rossi', 'Fair. So the real answer is: just use <button>.'],
      ['hannah-becker', 'Our linter flags onClick on a div now. Saved us a few times.'],
    ],
  },
];

/**
 * A linked GitHub account (Phase 5) for one seeded developer, so the GitHub parts of the editor
 * and the public profile work locally without an OAuth App.
 *
 * Clearly fake: GitHub doesn't allow two hyphens in a row in a login, so `devconnect--seed-…` can
 * never be a real account, and its links (which must point at https://github.com/, as the
 * database checks) lead to a 404 instead of a real person. The numeric id is made up too.
 */
export const SEED_GITHUB = {
  username: 'aarav-mehta',
  githubUserId: 900_000_001,
  login: 'devconnect--seed-aarav',
  repositories: [
    // [name, description, language, stars, forks, flags, days since last push]
    [
      'ledger-sql',
      'Double-entry ledger schema with PostgreSQL constraints.',
      'PLpgSQL',
      41,
      6,
      'featured',
      3,
    ],
    ['slow-query-notes', 'Write-ups of slow queries and how they got fast.', null, 28, 2, '', 12],
    [
      'node-rate-limiter',
      'Fixed-window and token-bucket limiters on Redis.',
      'TypeScript',
      19,
      4,
      'featured',
      30,
    ],
    [
      'pg-explain-viewer',
      'Renders EXPLAIN (ANALYZE, BUFFERS) output as a tree.',
      'TypeScript',
      12,
      1,
      '',
      45,
    ],
    ['dotfiles', 'Terminal and editor settings.', 'Shell', 3, 0, '', 2],
    ['express', 'Fork of the web framework, for a bug report.', 'JavaScript', 0, 0, 'fork', 200],
    ['old-blog', 'The previous version of my blog.', 'HTML', 7, 0, 'archived', 800],
    ['advent-of-code', null, 'Go', 1, 0, '', 20],
  ],
} as const satisfies {
  username: string;
  githubUserId: number;
  login: string;
  repositories: readonly (readonly [
    string,
    string | null,
    string | null,
    number,
    number,
    '' | 'featured' | 'fork' | 'archived',
    number,
  ])[];
};
