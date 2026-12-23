// A relative import rather than '@/lib/…': this file is rendered by a unit test, and vitest
// doesn't resolve Next's '@/' path alias.
import { parsePostContent } from '../../lib/post-content';

/**
 * A post's text, rendered with React elements only: every character goes through React's
 * escaping, so "<script>" in a post is shown as text, never run. There is no
 * dangerouslySetInnerHTML anywhere in the web app (eslint react/no-danger; docs/adr/0019).
 *
 * A Server Component (no hooks), so it also renders inside client components (the composer's
 * Preview uses it too).
 */
export function PostContent({ content }: { content: string }) {
  const blocks = parsePostContent(content);
  return (
    <div className="space-y-3 leading-relaxed">
      {blocks.map((block, index) =>
        block.kind === 'text' ? (
          <p key={index} className="break-words whitespace-pre-wrap">
            {block.parts.map((part, partIndex) =>
              part.kind === 'code' ? (
                <code
                  key={partIndex}
                  className="rounded bg-surface px-1 py-0.5 font-mono text-[0.9em] ring-1 ring-line"
                >
                  {part.value}
                </code>
              ) : (
                part.value
              ),
            )}
          </p>
        ) : (
          <figure key={index} className="overflow-hidden rounded-md border border-line bg-surface">
            {/* Every block gets a name: the language, or a hidden "Code" for screen readers, so
                someone who tabs onto the scrollable <pre> hears what it is. */}
            {block.language ? (
              <figcaption className="border-b border-line px-3 py-1 font-mono text-xs text-muted">
                {block.language}
              </figcaption>
            ) : (
              <figcaption className="sr-only">Code</figcaption>
            )}
            {/* tabIndex 0: a keyboard can only scroll an element it can focus. */}
            <pre
              tabIndex={0}
              className="overflow-x-auto px-3 py-2 font-mono text-sm focus-visible:outline-2 focus-visible:outline-accent"
            >
              <code>{block.code}</code>
            </pre>
          </figure>
        ),
      )}
    </div>
  );
}
