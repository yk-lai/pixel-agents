/**
 * custom: the markdown the chat panel renders (pure, DOM-free): the subset
 * Claude's replies use. Blocks: paragraphs, headings, fenced code, bullet and
 * numbered lists, tables, quotes, rules. Inline: code, bold, italic, links.
 * The result is data the panel turns into React elements, never HTML, so a
 * chat can't inject markup into the office.
 */

export type Inline =
  | { t: 'text'; text: string }
  | { t: 'code'; text: string }
  | { t: 'bold'; children: Inline[] }
  | { t: 'italic'; children: Inline[] }
  | { t: 'link'; href: string; children: Inline[] }
  | { t: 'br' };

export type Block =
  | { t: 'p'; inline: Inline[] }
  | { t: 'h'; level: number; inline: Inline[] }
  | { t: 'code'; text: string }
  | { t: 'list'; ordered: boolean; start: number; items: Inline[][] }
  | { t: 'table'; head: Inline[][]; rows: Inline[][][] }
  | { t: 'quote'; inline: Inline[] }
  | { t: 'hr' };

// A backtick fence's info string holds no backtick (```npm test``` is inline code).
const FENCE = /^\s*(`{3,}(?!.*`)|~{3,})/;
const HEADING = /^(#{1,6})\s+(.*)$/;
const BULLET = /^\s*[-*+]\s+(.*)$/;
const NUMBERED = /^\s*(\d+)[.)]\s+(.*)$/;
const RULE = /^\s*([-*_])(\s*\1){2,}\s*$/;
// A divider needs a pipe, so a bare `---` under a line stays a rule.
const TABLE_DIVIDER = /^(?=.*\|)\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;
const QUOTE = /^\s*>\s?(.*)$/;
const SAFE_HREF = /^(https?:\/\/|mailto:)/i;
// [text](url); the URL may hold one level of balanced parentheses (wiki/Foo_(bar)).
const LINK = /^\[([^\]]+)\]\(((?:[^()\s]|\([^()\s]*\))+)\)/;

/** A table row's cells: split on `|`, except an escaped `\|` or one inside `code`. */
function cells(line: string): string[] {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
  const out: string[] = [];
  let cell = '';
  let ticks = 0; // the backtick run that opened the code span we're in, or 0
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '\\' && s[i + 1] === '|') {
      cell += '|';
      i++;
    } else if (c === '`') {
      const run = /^`+/.exec(s.slice(i))![0].length;
      if (!ticks) ticks = s.indexOf('`'.repeat(run), i + run) > 0 ? run : 0;
      else if (run === ticks) ticks = 0;
      cell += '`'.repeat(run);
      i += run - 1;
    } else if (c === '|' && !ticks) {
      out.push(cell.trim());
      cell = '';
    } else cell += c;
  }
  out.push(cell.trim());
  return out;
}

function isTableStart(lines: string[], i: number): boolean {
  return lines[i].includes('|') && i + 1 < lines.length && TABLE_DIVIDER.test(lines[i + 1]);
}

/** Whether this line ends a paragraph (another block starts here). */
function startsBlock(lines: string[], i: number): boolean {
  const l = lines[i];
  return (
    l.trim() === '' ||
    FENCE.test(l) ||
    HEADING.test(l) ||
    BULLET.test(l) ||
    NUMBERED.test(l) ||
    RULE.test(l) ||
    QUOTE.test(l) ||
    isTableStart(lines, i)
  );
}

export function parseMarkdown(source: string): Block[] {
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  const blocks: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (line.trim() === '') {
      i++;
      continue;
    }
    const fence = FENCE.exec(line);
    if (fence) {
      // Closed by a bare run of the same character at least as long.
      const close = new RegExp(`^\\s*${fence[1][0]}{${fence[1].length},}\\s*$`);
      const body: string[] = [];
      i++;
      // An indented fence (under a list item) takes its indent off the body.
      const indent = new RegExp(`^[ \\t]{0,${line.length - line.trimStart().length}}`);
      while (i < lines.length && !close.test(lines[i])) body.push(lines[i++].replace(indent, ''));
      i++; // the closing fence (or past the end)
      blocks.push({ t: 'code', text: body.join('\n') });
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      blocks.push({ t: 'h', level: heading[1].length, inline: parseInline(heading[2]) });
      i++;
      continue;
    }
    if (RULE.test(line)) {
      blocks.push({ t: 'hr' });
      i++;
      continue;
    }
    if (isTableStart(lines, i)) {
      const head = cells(line).map(parseInline);
      i += 2;
      const rows: Inline[][][] = [];
      while (i < lines.length && lines[i].includes('|') && lines[i].trim() !== '') {
        rows.push(cells(lines[i++]).map(parseInline));
      }
      blocks.push({ t: 'table', head, rows });
      continue;
    }
    const bullet = BULLET.exec(line);
    const numbered = NUMBERED.exec(line);
    if (bullet || numbered) {
      const ordered = !bullet;
      const pattern = ordered ? NUMBERED : BULLET;
      const items: string[] = [];
      while (i < lines.length) {
        const m = pattern.exec(lines[i]);
        if (m) {
          items.push(ordered ? m[2] : m[1]);
          i++;
        } else if (
          lines[i].trim() !== '' &&
          /^\s+/.test(lines[i]) &&
          !FENCE.test(lines[i]) && // an indented code block ends the list and shows as code
          items.length > 0
        ) {
          // An indented continuation of the item above.
          items[items.length - 1] += '\n' + lines[i++].trim();
        } else break;
      }
      blocks.push({
        t: 'list',
        ordered,
        start: ordered ? Number(numbered![1]) : 1,
        items: items.map(parseInline),
      });
      continue;
    }
    if (QUOTE.test(line)) {
      const body: string[] = [];
      while (i < lines.length && QUOTE.test(lines[i])) body.push(QUOTE.exec(lines[i++])![1]);
      blocks.push({ t: 'quote', inline: parseInline(body.join('\n')) });
      continue;
    }
    const body: string[] = [line];
    i++;
    while (i < lines.length && !startsBlock(lines, i)) body.push(lines[i++]);
    blocks.push({ t: 'p', inline: parseInline(body.join('\n')) });
  }
  return blocks;
}

/** Inline markdown: `code`, **bold**, *italic* / _italic_, [text](url), line breaks. */
export function parseInline(text: string): Inline[] {
  const out: Inline[] = [];
  let plain = '';
  const flush = () => {
    if (plain) out.push({ t: 'text', text: plain });
    plain = '';
  };
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === '\n') {
      flush();
      out.push({ t: 'br' });
      i++;
      continue;
    }
    if (c === '\\' && i + 1 < text.length && /[\\`*_[\]()#|>-]/.test(text[i + 1])) {
      plain += text[i + 1];
      i += 2;
      continue;
    }
    if (c === '`') {
      const ticks = /^`+/.exec(text.slice(i))![0];
      const end = text.indexOf(ticks, i + ticks.length);
      if (end > i) {
        flush();
        out.push({ t: 'code', text: text.slice(i + ticks.length, end).trim() || ' ' });
        i = end + ticks.length;
        continue;
      }
    }
    if (c === '*' || c === '_') {
      const run = runLength(text, i);
      const n = Math.min(run, 3);
      const end = canOpen(text, i, c, n) ? closerOf(text, i + n, c, n) : -1;
      if (end > 0) {
        flush();
        const children = parseInline(text.slice(i + n, end));
        if (n === 1) out.push({ t: 'italic', children });
        else if (n === 2) out.push({ t: 'bold', children });
        else out.push({ t: 'bold', children: [{ t: 'italic', children }] });
        i = end + n;
        continue;
      }
      // Not emphasis: keep the whole run as text, so its pieces can't pair up.
      plain += c.repeat(run);
      i += run;
      continue;
    }
    if (c === '[') {
      const m = LINK.exec(text.slice(i));
      if (m) {
        flush();
        if (SAFE_HREF.test(m[2])) out.push({ t: 'link', href: m[2], children: parseInline(m[1]) });
        else out.push(...parseInline(m[1]));
        i += m[0].length;
        continue;
      }
    }
    plain += c;
    i++;
  }
  flush();
  return out;
}

/** How many of the character at `i` follow in a row from `i`. */
function runLength(text: string, i: number): number {
  let n = 1;
  while (text[i + n] === text[i]) n++;
  return n;
}

/**
 * Whether the run of `n` × `c` at `i` can open emphasis: not followed by a
 * space, and `_` not inside a word (snake_case, __init__).
 */
function canOpen(text: string, i: number, c: string, n: number): boolean {
  const next = text[i + n] ?? '';
  if (next === '' || /\s/.test(next)) return false;
  return !(c === '_' && /\w/.test(text[i - 1] ?? ''));
}

/**
 * Where the closer of an `n` × `c` opener starts, searching from `from`: first
 * with nesting (inner runs of `c` opened on the way must close first, so
 * `**a *b*** and **c**` ends at the `***`); failing that (an inner opener that
 * never closes, `**2*3 = 6**`), the first run of exactly `n` that can close.
 */
function closerOf(text: string, from: number, c: string, n: number): number {
  const nested = findClose(text, from, c, n, true);
  return nested >= 0 ? nested : findClose(text, from, c, n, false);
}

/**
 * One left-to-right pass of closerOf. A run can close when it isn't after a
 * space (for `_`, nor before a word character) and open when it isn't before a
 * space or the end (for `_`, nor after a word character). With `nested`, a
 * closing run first closes the inner runs still open; what is left closes ours
 * when it is exactly `n`, or longer with no text after it (the extra stars
 * stay text: `*foo**`). Code spans and backslash escapes are skipped.
 * -1 if there is no closer.
 */
function findClose(text: string, from: number, c: string, n: number, nested: boolean): number {
  const open: number[] = [];
  let j = from;
  while (j < text.length) {
    const ch = text[j];
    if (ch === '\\') {
      j += 2;
      continue;
    }
    if (ch === '`') {
      const ticks = /^`+/.exec(text.slice(j))![0];
      const end = text.indexOf(ticks, j + ticks.length);
      j = end > j ? end + ticks.length : j + ticks.length;
      continue;
    }
    if (ch !== c) {
      j++;
      continue;
    }
    const r = runLength(text, j);
    const before = text[j - 1];
    const after = text[j + r] ?? '';
    const canClose = j > from && !/\s/.test(before) && !(c === '_' && /\w/.test(after));
    const canOpen = after !== '' && !/\s/.test(after) && !(c === '_' && /\w/.test(before ?? ''));
    let rem = r;
    if (canClose) {
      while (nested && open.length > 0 && rem >= open[open.length - 1]) rem -= open.pop()!;
      const ours = rem === n || (nested && rem > n && !/[^\s\p{P}]/u.test(after));
      if (open.length === 0 && ours) return j + r - rem;
    }
    if (nested && canOpen && rem > 0) open.push(rem);
    j += r;
  }
  return -1;
}
