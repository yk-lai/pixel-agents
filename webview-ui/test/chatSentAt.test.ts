/** custom: the chat panel's "sent at" label (components/chatSentAt.ts). */

import { describe, expect, it } from 'vitest';

import { formatSentAt } from '../src/components/chatSentAt.js';

describe('formatSentAt', () => {
  const now = new Date(2026, 11, 11, 16, 30);

  it('shows only the time for today', () => {
    expect(formatSentAt(new Date(2026, 11, 11, 9, 5).toISOString(), now)).toBe('09:05');
  });

  it('adds the day before today, and the year in another year', () => {
    expect(formatSentAt(new Date(2026, 11, 10, 23, 59).toISOString(), now)).toBe('10 Dec, 23:59');
    expect(formatSentAt(new Date(2025, 0, 2, 7, 0).toISOString(), now)).toBe('2 Jan 2025, 07:00');
  });

  it('is empty without a readable timestamp', () => {
    expect(formatSentAt(undefined, now)).toBe('');
    expect(formatSentAt('not a date', now)).toBe('');
  });
});
