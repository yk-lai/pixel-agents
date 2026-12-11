/** custom: the chat panel's markdown subset (components/chatMarkdownParser.ts). */

import { describe, expect, it } from 'vitest';

import { parseInline, parseMarkdown } from '../src/components/chatMarkdownParser.js';

describe('chat markdown blocks', () => {
  it('reads a typical reply', () => {
    const blocks = parseMarkdown(
      [
        '**What it does:**',
        '- **Widget:** the button is hidden.',
        '- **Server:** calls are refused.',
        '',
        '| Suite | Passed |',
        '|---|---|',
        '| api | 67 |',
        '| web | 245 |',
        '',
        '1. first',
        '2. second',
        '',
        '```ts',
        'const a = 1;',
        '```',
        '## Next',
        '> quoted',
        '---',
      ].join('\n'),
    );
    expect(blocks.map((b) => b.t)).toEqual([
      'p',
      'list',
      'table',
      'list',
      'code',
      'h',
      'quote',
      'hr',
    ]);
    const list = blocks[1] as Extract<(typeof blocks)[number], { t: 'list' }>;
    expect(list.ordered).toBe(false);
    expect(list.items[0][0]).toEqual({ t: 'bold', children: [{ t: 'text', text: 'Widget:' }] });
    const table = blocks[2] as Extract<(typeof blocks)[number], { t: 'table' }>;
    expect(table.head.map((c) => c[0])).toEqual([
      { t: 'text', text: 'Suite' },
      { t: 'text', text: 'Passed' },
    ]);
    expect(table.rows).toHaveLength(2);
    expect(blocks[4]).toEqual({ t: 'code', text: 'const a = 1;' });
    expect(blocks[5]).toMatchObject({ t: 'h', level: 2 });
  });

  it('keeps a numbered list start and joins wrapped paragraph lines', () => {
    const [list, p] = parseMarkdown('3. three\n4. four\n\nline one\nline two');
    expect(list).toMatchObject({ t: 'list', ordered: true, start: 3 });
    expect(p).toEqual({
      t: 'p',
      inline: [{ t: 'text', text: 'line one' }, { t: 'br' }, { t: 'text', text: 'line two' }],
    });
  });

  it('keeps an unclosed fence as code to the end', () => {
    expect(parseMarkdown('```\nhalf written')).toEqual([{ t: 'code', text: 'half written' }]);
  });
});

describe('chat markdown inline', () => {
  it('reads code, bold, italic and links', () => {
    expect(parseInline('run `npm test` *now* [PR 759](https://example.com/pull/759)')).toEqual([
      { t: 'text', text: 'run ' },
      { t: 'code', text: 'npm test' },
      { t: 'text', text: ' ' },
      { t: 'italic', children: [{ t: 'text', text: 'now' }] },
      { t: 'text', text: ' ' },
      {
        t: 'link',
        href: 'https://example.com/pull/759',
        children: [{ t: 'text', text: 'PR 759' }],
      },
    ]);
  });

  it('leaves snake_case, lone stars and unsafe links alone', () => {
    expect(parseInline('VOICE_PUBLIC_BASE and a * b')).toEqual([
      { t: 'text', text: 'VOICE_PUBLIC_BASE and a * b' },
    ]);
    expect(parseInline('[x](javascript:alert(1))')).toEqual([
      { t: 'text', text: 'x' },
      { t: 'text', text: ')' },
    ]);
  });

  it('keeps markdown inside code as text', () => {
    expect(parseInline('`**not bold**`')).toEqual([{ t: 'code', text: '**not bold**' }]);
  });
});
