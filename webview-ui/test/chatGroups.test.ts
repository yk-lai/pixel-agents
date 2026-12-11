/** custom: runs of tool lines group into one box (components/chatGroups.ts). */

import { describe, expect, it } from 'vitest';

import { chatRows } from '../src/components/chatGroups.js';

describe('chatRows', () => {
  it('groups each run of tool lines and leaves messages alone', () => {
    const rows = chatRows([
      { kind: 'user', text: 'go' },
      { kind: 'tool', text: 'a' },
      { kind: 'tool', text: 'b' },
      { kind: 'assistant', text: 'done' },
      { kind: 'tool', text: 'c' },
    ]);
    expect(
      rows.map((r) => (r.kind === 'tools' ? r.entries.map((e) => e.text) : r.entry.text)),
    ).toEqual(['go', ['a', 'b'], 'done', ['c']]);
    expect(rows.map((r) => r.key)).toEqual([0, 1, 3, 4]);
  });
});
