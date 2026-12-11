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

  it('shows a fence indented under a list item as code', () => {
    const blocks = parseMarkdown('1. Install:\n   ```bash\n   npm i\n   ```\n2. Run');
    expect(blocks.map((b) => b.t)).toEqual(['list', 'code', 'list']);
    expect(blocks[1]).toEqual({ t: 'code', text: 'npm i' });
    expect(parseMarkdown('- a\n\t```\n\tx\n\t```')[1]).toEqual({ t: 'code', text: 'x' });
    expect(blocks[2]).toMatchObject({ start: 2 });
  });

  it('closes a fence only on a bare run at least as long', () => {
    expect(parseMarkdown('````md\n```ts\nx\n```\n````')).toEqual([
      { t: 'code', text: '```ts\nx\n```' },
    ]);
  });

  it('needs a pipe in a table divider and keeps pipes in code cells', () => {
    expect(parseMarkdown('Status a | b\n---').map((b) => b.t)).toEqual(['p', 'hr']);
    const [table] = parseMarkdown('| cmd | note |\n|---|---|\n| `a | b` | x |');
    expect(table).toMatchObject({ t: 'table' });
    const row = (table as Extract<typeof table, { t: 'table' }>).rows[0];
    expect(row).toEqual([[{ t: 'code', text: 'a | b' }], [{ t: 'text', text: 'x' }]]);
  });

  it('reads a line of inline triple backticks as text, not a fence', () => {
    expect(parseMarkdown('```npm test``` runs it\nafter').map((b) => b.t)).toEqual(['p']);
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
    expect(parseInline('[x](javascript:alert(1))')).toEqual([{ t: 'text', text: 'x' }]);
  });

  it('leaves dunders, globs and a lone run of stars alone', () => {
    expect(parseInline('edit my__init__file and src/**/*.ts')).toEqual([
      { t: 'text', text: 'edit my__init__file and src/**/*.ts' },
    ]);
  });

  it('nests bold and italic', () => {
    expect(parseInline('***both***')).toEqual([
      { t: 'bold', children: [{ t: 'italic', children: [{ t: 'text', text: 'both' }] }] },
    ]);
    expect(parseInline('*a **b** c*')).toEqual([
      {
        t: 'italic',
        children: [
          { t: 'text', text: 'a ' },
          { t: 'bold', children: [{ t: 'text', text: 'b' }] },
          { t: 'text', text: ' c' },
        ],
      },
    ]);
  });

  it('closes two levels with one longer run', () => {
    expect(parseInline('**see *foo***')).toEqual([
      {
        t: 'bold',
        children: [
          { t: 'text', text: 'see ' },
          { t: 'italic', children: [{ t: 'text', text: 'foo' }] },
        ],
      },
    ]);
    expect(parseInline('*a **b***')).toEqual([
      {
        t: 'italic',
        children: [
          { t: 'text', text: 'a ' },
          { t: 'bold', children: [{ t: 'text', text: 'b' }] },
        ],
      },
    ]);
  });

  it('ends a nested span at its own run, not a later one', () => {
    expect(parseInline('**a *b*** and **c**')).toEqual([
      {
        t: 'bold',
        children: [
          { t: 'text', text: 'a ' },
          { t: 'italic', children: [{ t: 'text', text: 'b' }] },
        ],
      },
      { t: 'text', text: ' and ' },
      { t: 'bold', children: [{ t: 'text', text: 'c' }] },
    ]);
    expect(parseInline('**Note: 2*3 = 6**')).toEqual([
      { t: 'bold', children: [{ t: 'text', text: 'Note: 2*3 = 6' }] },
    ]);
    expect(parseInline('*foo**')).toEqual([
      { t: 'italic', children: [{ t: 'text', text: 'foo' }] },
      { t: 'text', text: '*' },
    ]);
  });

  it('never closes emphasis on an escaped star', () => {
    expect(parseInline('*a\\*')).toEqual([{ t: 'text', text: '*a*' }]);
  });

  it('keeps balanced parentheses in a link URL', () => {
    expect(parseInline('[wiki](https://en.wikipedia.org/wiki/Foo_(bar)).')).toEqual([
      {
        t: 'link',
        href: 'https://en.wikipedia.org/wiki/Foo_(bar)',
        children: [{ t: 'text', text: 'wiki' }],
      },
      { t: 'text', text: '.' },
    ]);
  });

  it('keeps markdown inside code as text', () => {
    expect(parseInline('`**not bold**`')).toEqual([{ t: 'code', text: '**not bold**' }]);
  });
});
