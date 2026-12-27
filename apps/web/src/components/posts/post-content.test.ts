import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { PostContent } from './post-content';

// createElement instead of JSX keeps this a .test.ts file, which the vitest config already runs.
const render = (content: string) => renderToStaticMarkup(createElement(PostContent, { content }));

const FENCE = '```';

describe('PostContent', () => {
  it('escapes markup in text, inline code and code blocks', () => {
    const attack = '<script>alert(1)</script>';
    const html = render(`${attack}\n\`${attack}\`\n${FENCE}html\n${attack}\n${FENCE}`);

    expect(html).not.toContain('<script>');
    // Without the spans that colour the code.
    const text = html.replace(/<\/?span[^>]*>/g, '');
    expect(text.match(/&lt;script&gt;alert\(1\)&lt;\/script&gt;/g)).toHaveLength(3);
  });

  it('renders a code block as a keyboard-scrollable <pre> named by its language', () => {
    const html = render(`${FENCE}ts\nconst x = 1;\n${FENCE}`);

    expect(html).toContain('<figcaption');
    expect(html).toContain('>ts</figcaption>');
    const [, code = ''] = /<pre tabindex="0"[^>]*><code>(.*)<\/code><\/pre>/.exec(html) ?? [];
    expect(code.replace(/<[^>]+>/g, '')).toBe('const x = 1;');
  });

  it('colours the pieces of a language it knows, and leaves others alone', () => {
    expect(render(`${FENCE}ts\nconst x = 1;\n${FENCE}`)).toMatch(
      /<span class="[^"]*text-code-keyword">const<\/span> x = <span class="text-code-number">1<\/span>;/,
    );
    expect(render(`${FENCE}klingon\nconst x = 1;\n${FENCE}`)).toContain(
      '<code>const x = 1;</code>',
    );
  });

  it('names a block without a language with a visually hidden "Code"', () => {
    const html = render(`${FENCE}\nx\n${FENCE}`);

    expect(html).toContain('<figcaption class="sr-only">Code</figcaption>');
  });

  it('renders inline code as <code> inside the paragraph', () => {
    expect(render('use `npm ci` here')).toMatch(/<p[^>]*>use <code[^>]*>npm ci<\/code> here<\/p>/);
  });
});
