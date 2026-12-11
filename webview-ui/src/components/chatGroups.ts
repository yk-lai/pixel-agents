/** custom: the chat panel's rows (pure): each run of tool lines becomes one box. */

import type { AgentChatEntry } from '../../../core/src/messages.js';

export type ChatRow =
  | { kind: 'tools'; key: number; entries: AgentChatEntry[] }
  | { kind: 'entry'; key: number; entry: AgentChatEntry };

export function chatRows(entries: AgentChatEntry[]): ChatRow[] {
  const rows: ChatRow[] = [];
  entries.forEach((entry, i) => {
    const last = rows[rows.length - 1];
    if (entry.kind !== 'tool') rows.push({ kind: 'entry', key: i, entry });
    else if (last?.kind === 'tools') last.entries.push(entry);
    else rows.push({ kind: 'tools', key: i, entries: [entry] });
  });
  return rows;
}
