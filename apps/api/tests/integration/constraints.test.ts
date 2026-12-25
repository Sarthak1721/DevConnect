import { count, eq, sql } from 'drizzle-orm';
import type { PgTable } from 'drizzle-orm/pg-core';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../../src/db/client';
import {
  comments,
  follows,
  githubAccounts,
  githubRepositories,
  postLikes,
  posts,
  profiles,
  refreshTokens,
  skills,
  userSkills,
  users,
  type SocialLinks,
} from '../../src/db/schema';
import { PG_ERROR_CODES } from '../../src/lib/pg-errors';
import { expectDbError, resetDatabase } from '../helpers/db';
import { createComment, createPost, createUser, follow, likePost } from '../helpers/factories';

// These tests talk to the database directly, below the API. They prove that the rules hold no
// matter which code path writes the data: a bug in a future endpoint can't break them.
const { UNIQUE_VIOLATION, CHECK_VIOLATION, FOREIGN_KEY_VIOLATION } = PG_ERROR_CODES;

async function countRows(table: PgTable): Promise<number | undefined> {
  const [row] = await db.select({ value: count() }).from(table);
  return row?.value;
}

beforeEach(resetDatabase);

describe('users', () => {
  it('rejects a second account with the same email', async () => {
    await createUser({ email: 'ada@example.com' });

    await expectDbError(createUser({ email: 'ada@example.com' }), {
      code: UNIQUE_VIOLATION,
      constraint: 'users_email_key',
    });
  });

  it('stores emails in lower case only, so uniqueness is case-insensitive', async () => {
    await expectDbError(createUser({ email: 'Ada@Example.com' }), {
      code: CHECK_VIOLATION,
      constraint: 'users_email_valid',
    });
  });

  it.each(['ab', 'x'.repeat(31), '-ada', 'ada-', 'a--da', 'Ada', 'ada_l', 'ada l'])(
    'rejects the username %j',
    async (username) => {
      await expectDbError(createUser({ username }), {
        code: CHECK_VIOLATION,
        constraint: 'users_username_format',
      });
    },
  );

  it.each(['ada', 'ada-lovelace', 'dev-2026', 'x'.repeat(30)])(
    'accepts the username %j',
    async (username) => {
      await expect(createUser({ username })).resolves.toMatchObject({ username });
    },
  );

  it('can never contain "me", which GET /users/me relies on (3-character minimum)', async () => {
    await expectDbError(createUser({ username: 'me' }), {
      code: CHECK_VIOLATION,
      constraint: 'users_username_format',
    });
  });

  it.each(['', ' Ada', 'Ada ', 'x'.repeat(51)])('rejects the display name %j', async (name) => {
    await expectDbError(createUser({ name }), {
      code: CHECK_VIOLATION,
      constraint: 'users_name_valid',
    });
  });

  it('requires the avatar URL and its Cloudinary id together', async () => {
    await expectDbError(createUser({ avatarUrl: 'https://res.cloudinary.com/demo/a.webp' }), {
      code: CHECK_VIOLATION,
      constraint: 'users_avatar_fields_together',
    });
  });
});

describe('profiles', () => {
  it('rejects portfolio links that are not http(s), such as javascript: URLs', async () => {
    const user = await createUser();

    await expectDbError(
      db
        .update(profiles)
        .set({ portfolioUrl: 'javascript:alert(1)' })
        .where(eq(profiles.userId, user.id)),
      { code: CHECK_VIOLATION, constraint: 'profiles_portfolio_url_valid' },
    );
  });

  it('caps experience at 20 entries', async () => {
    const user = await createUser();
    const entry = { title: 'Engineer', company: 'Acme', startDate: '2024-01', endDate: null };

    await expectDbError(
      db
        .update(profiles)
        .set({ experience: Array.from({ length: 21 }, () => entry) })
        .where(eq(profiles.userId, user.id)),
      { code: CHECK_VIOLATION, constraint: 'profiles_experience_max_20' },
    );
  });

  it('requires social_links to be a JSON object', async () => {
    const user = await createUser();

    await expectDbError(
      db
        .update(profiles)
        .set({ socialLinks: ['https://github.com/ada'] as unknown as SocialLinks })
        .where(eq(profiles.userId, user.id)),
      { code: CHECK_VIOLATION, constraint: 'profiles_social_links_is_object' },
    );
  });

  // Raw SQL on purpose: these rows bypass every API rule, and the database must still refuse them.
  it.each([
    ['an unknown key', '{"mastodon": "https://example.social/@ada"}', 'known_keys'],
    ['http instead of https', '{"github": "http://github.com/ada"}', 'values_https'],
    [
      'an upper-case scheme (the API stores canonical links)',
      '{"x": "HTTPS://x.com/ada"}',
      'values_https',
    ],
    ['a javascript: link', '{"website": "javascript:alert(1)"}', 'values_https'],
    ['a number', '{"website": 42}', 'values_https'],
    ['a nested object', '{"website": {"url": "https://example.com"}}', 'values_https'],
  ])('refuses social links with %s', async (_reason, links, rule) => {
    const user = await createUser();

    await expectDbError(
      db.execute(
        sql`update profiles set social_links = ${links}::jsonb where user_id = ${user.id}`,
      ),
      { code: CHECK_VIOLATION, constraint: `profiles_social_links_${rule}` },
    );
  });

  it('accepts the four known links when they are https', async () => {
    const user = await createUser();
    const links: SocialLinks = {
      github: 'https://github.com/ada',
      linkedin: 'https://www.linkedin.com/in/ada',
      x: 'https://x.com/ada',
      website: 'https://example.com/',
    };

    await db.update(profiles).set({ socialLinks: links }).where(eq(profiles.userId, user.id));
    const [row] = await db
      .select({ socialLinks: profiles.socialLinks })
      .from(profiles)
      .where(eq(profiles.userId, user.id));
    expect(row?.socialLinks).toEqual(links);
  });
});

describe('user_skills', () => {
  it('allows at most 20 skills per user (positions 0-19, unique per user)', async () => {
    const user = await createUser();
    const created = await db
      .insert(skills)
      .values(Array.from({ length: 21 }, (_, i) => ({ name: `Skill ${i}`, slug: `skill-${i}` })))
      .returning();
    const extra = created.pop();
    if (!extra) throw new Error('expected 21 skills');

    await db
      .insert(userSkills)
      .values(created.map((skill, position) => ({ userId: user.id, skillId: skill.id, position })));

    await expectDbError(
      db.insert(userSkills).values({ userId: user.id, skillId: extra.id, position: 20 }),
      { code: CHECK_VIOLATION, constraint: 'user_skills_position_range' },
    );
    await expectDbError(
      db.insert(userSkills).values({ userId: user.id, skillId: extra.id, position: 0 }),
      { code: UNIQUE_VIOLATION, constraint: 'user_skills_user_position_key' },
    );
  });
});

describe('follows', () => {
  it('rejects following yourself', async () => {
    const ada = await createUser();

    await expectDbError(follow(ada.id, ada.id), {
      code: CHECK_VIOLATION,
      constraint: 'follows_not_self',
    });
  });

  it('rejects a duplicate follow, and ON CONFLICT DO NOTHING makes repeating safe', async () => {
    const [ada, linus] = [await createUser(), await createUser()];
    await follow(ada.id, linus.id);

    await expectDbError(db.insert(follows).values({ followerId: ada.id, followeeId: linus.id }), {
      code: UNIQUE_VIOLATION,
      constraint: 'follows_pkey',
    });
    // What the API's repeat-safe "follow" does: nothing inserted, no error.
    await expect(follow(ada.id, linus.id)).resolves.toEqual([]);
  });
});

describe('posts', () => {
  it.each([
    ['empty', ''],
    ['whitespace only', '  \n\t '],
    ['over 3,000 characters', 'x'.repeat(3001)],
  ])('rejects %s content', async (_label, content) => {
    const author = await createUser();

    await expectDbError(createPost(author.id, { content }), {
      code: CHECK_VIOLATION,
      constraint: 'posts_content_valid',
    });
  });

  it('accepts exactly 3,000 characters', async () => {
    const author = await createUser();

    await expect(createPost(author.id, { content: 'x'.repeat(3000) })).resolves.toBeDefined();
  });

  it('rejects a duplicate like', async () => {
    const author = await createUser();
    const post = await createPost(author.id);
    await likePost(author.id, post.id);

    await expectDbError(db.insert(postLikes).values({ userId: author.id, postId: post.id }), {
      code: UNIQUE_VIOLATION,
      constraint: 'post_likes_pkey',
    });
  });
});

// posts.content (migration 0006) and comments.content (0007) share one rule (allowedTextCharacters),
// so both tables get the same cases.
const CONTENT_TABLES = [
  {
    table: 'post',
    migration: '0006',
    constraint: 'posts_content_characters',
    write: async (content: string) => {
      const author = await createUser();
      return (await createPost(author.id, { content })).content;
    },
  },
  {
    table: 'comment',
    migration: '0007',
    constraint: 'comments_content_characters',
    write: async (content: string) => {
      const author = await createUser();
      const post = await createPost(author.id);
      return (await createComment(post.id, author.id, { content })).content;
    },
  },
] as const;

describe.each(CONTENT_TABLES)(
  '$table content characters (migration $migration)',
  ({ constraint, write }) => {
    const hex = (character: string) =>
      `U+${(character.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0')}`;

    // The edges of every refused range: the C0 controls around \t and \n (\r included), DEL and
    // the C1 controls, then the bidi embeddings/overrides and isolates.
    it.each(
      [
        '\u0001',
        '\u0008',
        '\u000b',
        '\u000d',
        '\u001f',
        '\u007f',
        '\u009f',
        '\u202a',
        '\u202e',
        '\u2066',
        '\u2069',
      ].map((character) => [hex(character), character]),
    )('refuses %s', async (_label, character) => {
      await expectDbError(write(`a${character}b`), { code: CHECK_VIOLATION, constraint });
    });

    // Their neighbours, which must stay allowed, and the right-to-left marks.
    it.each(
      [
        '\t',
        '\n',
        ' ',
        '\u00a0',
        '\u2029',
        '\u202f',
        '\u2065',
        '\u206a',
        '\u061c',
        '\u200e',
        '\u200f',
      ].map((character) => [hex(character), character]),
    )('accepts %s', async (_label, character) => {
      await expect(write(`a${character}b`)).resolves.toBe(`a${character}b`);
    });

    it('accepts escapes written out as plain text, which proves the regex got real \\u escapes', async () => {
      // A backslash followed by "u202E" is six ordinary characters, as in pasted code. Had the
      // migration's backslashes come out wrong, the class would contain "\", "u", "2", ... instead.
      const pasted = String.raw`const rlo = '\u202E'; path = 'C:\Users\dev'; print("a\nb")`;

      await expect(write(pasted)).resolves.toBe(pasted);
    });
  },
);

it('stores one definition for both character checks', async () => {
  const { rows } = await db.execute<{ conname: string; definition: string }>(sql`
    select conname, pg_get_constraintdef(oid) as definition from pg_constraint
     where conname in ('posts_content_characters', 'comments_content_characters')
     order by conname
  `);
  expect(rows.map((row) => row.conname)).toEqual([
    'comments_content_characters',
    'posts_content_characters',
  ]);
  const [comment, post] = rows.map((row) => row.definition.replace(/^CHECK \(\(\w+ /, ''));
  expect(comment).toBe(post);
  // The class starts with the real escape \u0001, not "\\u0001" (an escaped backslash).
  expect(post).toContain(String.raw`'[\u0001-\u0008`);
});

describe('comments', () => {
  it('accepts a reply to a top-level comment', async () => {
    const author = await createUser();
    const post = await createPost(author.id);
    const comment = await createComment(post.id, author.id);

    await expect(
      createComment(post.id, author.id, { parentId: comment.id }),
    ).resolves.toMatchObject({ parentId: comment.id });
  });

  it('rejects a reply to a reply (replies go one level deep)', async () => {
    const author = await createUser();
    const post = await createPost(author.id);
    const comment = await createComment(post.id, author.id);
    const reply = await createComment(post.id, author.id, { parentId: comment.id });

    await expectDbError(createComment(post.id, author.id, { parentId: reply.id }), {
      code: CHECK_VIOLATION,
      constraint: 'comments_one_reply_level',
    });
  });

  it('rejects a reply whose parent belongs to a different post', async () => {
    const author = await createUser();
    const [postA, postB] = [await createPost(author.id), await createPost(author.id)];
    const commentOnA = await createComment(postA.id, author.id);

    await expectDbError(createComment(postB.id, author.id, { parentId: commentOnA.id }), {
      code: FOREIGN_KEY_VIOLATION,
      constraint: 'comments_parent_same_post_fk',
    });
  });
});

describe('refresh_tokens', () => {
  it('only stores hex-encoded SHA-256 digests, never a raw token', async () => {
    const user = await createUser();
    const now = Date.now();

    await expectDbError(
      db.insert(refreshTokens).values({
        userId: user.id,
        familyId: user.id,
        tokenHash: 'raw-token-that-should-have-been-hashed',
        expiresAt: new Date(now + 7 * 86_400_000),
        familyExpiresAt: new Date(now + 30 * 86_400_000),
      }),
      { code: CHECK_VIOLATION, constraint: 'refresh_tokens_token_hash_format' },
    );
  });
});

describe('github snapshot texts (migration 0005)', () => {
  async function linkedUser() {
    const user = await createUser();
    await db.insert(githubAccounts).values({ userId: user.id, githubUserId: 7, login: 'ada' });
    return user;
  }

  function repo(userId: string, overrides: Partial<typeof githubRepositories.$inferInsert> = {}) {
    return db.insert(githubRepositories).values({
      userId,
      githubRepoId: 1,
      name: 'engine',
      htmlUrl: 'https://github.com/ada/engine',
      ...overrides,
    });
  }

  it('accepts texts at their caps, counted in code points', async () => {
    const user = await linkedUser();
    // 300 emoji are 600 UTF-16 units but 300 characters for char_length.
    await repo(user.id, {
      name: 'n'.repeat(100),
      description: '😀'.repeat(300),
      language: 'l'.repeat(50),
    });
    expect(await countRows(githubRepositories)).toBe(1);
  });

  it.each([
    ['an empty name', { name: '' }, 'github_repositories_name_length'],
    ['a name over 100', { name: 'n'.repeat(101) }, 'github_repositories_name_length'],
    [
      'a description over 300',
      { description: 'd'.repeat(301) },
      'github_repositories_description_length',
    ],
    ['a language over 50', { language: 'l'.repeat(51) }, 'github_repositories_language_length'],
  ])('rejects %s', async (_label, overrides, constraint) => {
    const user = await linkedUser();
    await expectDbError(repo(user.id, overrides), { code: CHECK_VIOLATION, constraint });
  });

  it('rejects an ETag over 200 characters', async () => {
    const user = await linkedUser();
    await expectDbError(
      db
        .update(githubAccounts)
        .set({ reposEtag: 'e'.repeat(201) })
        .where(eq(githubAccounts.userId, user.id)),
      { code: CHECK_VIOLATION, constraint: 'github_accounts_repos_etag_length' },
    );
  });
});

describe('cascading deletes', () => {
  it('deleting a user deletes everything that belongs to them', async () => {
    const ada = await createUser();
    const linus = await createUser();
    const post = await createPost(ada.id);
    await createComment(post.id, linus.id);
    await likePost(linus.id, post.id);
    await follow(ada.id, linus.id);
    await follow(linus.id, ada.id);
    const [skill] = await db.insert(skills).values({ name: 'Rust', slug: 'rust' }).returning();
    if (!skill) throw new Error('expected a skill');
    await db.insert(userSkills).values({ userId: ada.id, skillId: skill.id, position: 0 });
    await db.insert(githubAccounts).values({ userId: ada.id, githubUserId: 1, login: 'ada' });
    await db.insert(githubRepositories).values({
      userId: ada.id,
      githubRepoId: 42,
      name: 'engine',
      htmlUrl: 'https://github.com/ada/engine',
    });

    await db.delete(users).where(eq(users.id, ada.id));

    expect(await countRows(profiles)).toBe(1); // Linus's profile
    expect(await countRows(posts)).toBe(0);
    expect(await countRows(comments)).toBe(0);
    expect(await countRows(postLikes)).toBe(0);
    expect(await countRows(follows)).toBe(0);
    expect(await countRows(userSkills)).toBe(0);
    expect(await countRows(githubAccounts)).toBe(0);
    expect(await countRows(githubRepositories)).toBe(0);
    // The skill itself stays: it's shared vocabulary, other users may have it.
    expect(await countRows(skills)).toBe(1);
  });

  it('deleting a top-level comment deletes its replies', async () => {
    const author = await createUser();
    const post = await createPost(author.id);
    const comment = await createComment(post.id, author.id);
    await createComment(post.id, author.id, { parentId: comment.id });
    await createComment(post.id, author.id, { parentId: comment.id });

    await db.delete(comments).where(eq(comments.id, comment.id));

    const [row] = await db
      .select({ value: count() })
      .from(comments)
      .where(eq(comments.postId, post.id));
    expect(row?.value).toBe(0);
  });
});

describe('indexes behind cascading deletes', () => {
  it('every foreign key has an index that starts with all of its columns (migration 0011)', async () => {
    // Without one, each deleted row costs a wider search: 8.6 s for a post with 7,000 comments.
    const { rows } = await db.execute<{ foreign_key: string }>(sql`
      select con.conname as foreign_key
        from pg_constraint as con
       where con.contype = 'f'
         and not exists (
           select 1 from pg_index as i
            where i.indrelid = con.conrelid
              and con.conkey @> (i.indkey::int2[])[0:cardinality(con.conkey) - 1]
              and con.conkey <@ (i.indkey::int2[])[0:cardinality(con.conkey) - 1]
         )
    `);
    expect(rows).toEqual([]);
  });
});

describe('generated search column', () => {
  it('fills search_vector automatically, reducing words to their roots', async () => {
    const author = await createUser();
    const post = await createPost(author.id, {
      content: 'Benchmarking queries while running Postgres',
    });

    const [row] = await db
      .select({ vector: sql<string>`${posts.searchVector}::text` })
      .from(posts)
      .where(eq(posts.id, post.id));
    expect(row?.vector).toContain("'run'");
    expect(row?.vector).toContain("'benchmark'");
  });

  it('stores developer words the way search_text() writes them', async () => {
    const author = await createUser();
    const post = await createPost(author.id, { content: 'Node.js, C++ and C# with CI/CD' });

    const [row] = await db
      .select({
        vector: sql<string>`${posts.searchVector}::text`,
        text: sql<string>`search_text(${posts.content})`,
        same: sql<boolean>`${posts.searchVector} = to_tsvector('english', search_text(${posts.content}))`,
      })
      .from(posts)
      .where(eq(posts.id, post.id));
    expect(row?.text).toBe('Node_js, cpp and Csharp with CI_CD');
    expect(row?.vector).toBe("'cd':8 'ci':7 'cpp':3 'csharp':5 'js':2 'node':1");
    expect(row?.same).toBe(true);
  });

  it('is still indexed after migration 0009 changed its formula', async () => {
    const { rows } = await db.execute<{ indexdef: string }>(
      sql`select indexdef from pg_indexes where indexname = 'posts_search_vector_idx'`,
    );
    expect(rows).toEqual([
      {
        indexdef: 'CREATE INDEX posts_search_vector_idx ON public.posts USING gin (search_vector)',
      },
    ]);
  });
});

describe('settings of the database', () => {
  it('gives every new connection the page cost of migration 0010', async () => {
    const { rows } = await db.execute<{ random_page_cost: string }>(sql`show random_page_cost`);
    expect(rows).toEqual([{ random_page_cost: '1.1' }]);
  });
});
