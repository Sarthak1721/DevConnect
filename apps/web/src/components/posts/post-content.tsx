// A relative import rather than '@/lib/…': this file is rendered by a unit test, and vitest
// doesn't resolve Next's '@/' path alias.
import { type CodeKind, highlight } from '../../lib/highlight';
import { parsePostContent } from '../../lib/post-content';
import { CopyButton } from './copy-button';

const CODE_COLOURS: Record<CodeKind, string> = {
  keyword: 'font-semibold text-code-keyword',
  string: 'text-code-string',
  number: 'text-code-number',
  name: 'text-code-name',
  comment: 'text-code-comment',
};

/**
 * A post's text, rendered with React elements only: every character goes through React's
 * escaping, so "<script>" in a post is shown as text, never run. There is no
 * dangerouslySetInnerHTML anywhere in the web app (eslint react/no-danger; docs/adr/0019).
 *
 * A Server Component (no hooks), so it also renders inside client components (the composer's
 * Preview uses it too).
 */
export function PostContent({
  content,
  size = 'post',
}: {
  content: string;
  /** Comments are a little smaller than posts. */
  size?: 'post' | 'comment';
}) {
  const blocks = parsePostContent(content);
  return (
    <div className={`flex flex-col gap-3 ${size === 'post' ? 'text-post' : 'text-base'}`}>
      {blocks.map((block, index) =>
        block.kind === 'text' ? (
          <p key={index} className="text-pretty wrap-anywhere whitespace-pre-wrap">
            {block.parts.map((part, partIndex) =>
              part.kind === 'code' ? (
                <code
                  key={partIndex}
                  className="rounded-md bg-surface px-1.5 py-0.5 font-mono text-[0.88em]"
                >
                  {part.value}
                </code>
              ) : (
                part.value
              ),
            )}
          </p>
        ) : (
          <figure key={index} className="overflow-hidden rounded-2xl bg-surface">
            {/* Every block gets a name: the language, or a hidden "Code" for screen readers, so
                someone who tabs onto the scrollable <pre> hears what it is. */}
            <div className="flex min-h-10.5 items-center justify-between pt-1.5 pr-2 pl-3.5 sm:pl-5">
              <figcaption
                className={block.language ? 'font-mono text-small text-muted' : 'sr-only'}
              >
                {block.language ?? 'Code'}
              </figcaption>
              <CopyButton />
            </div>
            {/* tabIndex 0: a keyboard can only scroll an element it can focus. The outline goes inside,
                where the rounded figure can't cut it off. */}
            <pre
              tabIndex={0}
              className="overflow-x-auto rounded-2xl px-3.5 pt-2 pb-3.5 font-mono text-small leading-[1.6] focus-visible:-outline-offset-3 sm:px-5 sm:pb-4.5"
            >
              <code>
                {highlight(block.language, block.code).map(({ kind, text }, piece) =>
                  kind === null ? (
                    text
                  ) : (
                    <span key={piece} className={CODE_COLOURS[kind]}>
                      {text}
                    </span>
                  ),
                )}
              </code>
            </pre>
          </figure>
        ),
      )}
    </div>
  );
}
