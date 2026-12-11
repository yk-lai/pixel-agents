/**
 * custom: a chat entry's "sent at" (pure): the time alone for today, with the
 * day before it otherwise, and the year too when it isn't this year. Local
 * time, 24-hour. Empty for a missing or unreadable timestamp.
 */

import { MONTHS } from './ui/pixelFont.js';

const pad = (n: number) => String(n).padStart(2, '0');

export function formatSentAt(iso: string | undefined, now = new Date()): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const time = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  if (sameDay) return time;
  const caps = MONTHS[d.getMonth()];
  const month = caps[0] + caps.slice(1).toLowerCase();
  const day =
    d.getFullYear() === now.getFullYear()
      ? `${d.getDate()} ${month}`
      : `${d.getDate()} ${month} ${d.getFullYear()}`;
  return `${day}, ${time}`;
}
