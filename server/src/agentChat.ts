/**
 * custom: an agent's chat, read-only, for the office's chat panel.
 *
 * One ChatWatch per connection: watchAgentChat picks the agent, the watch
 * sends the tail of its transcript (`reset`), then polls the file and sends
 * each new entry as it is written. It follows the agent to a new transcript
 * (/clear) and stops on its own when the agent leaves.
 */

import * as fs from 'fs';

import type { AgentChatEntry } from '../../core/src/messages.js';
import type { AgentStateStore } from './agentStateStore.js';
import {
  CHAT_ENTRY_MAX_CHARS,
  CHAT_INITIAL_ENTRIES,
  CHAT_INITIAL_READ_BYTES,
  CHAT_POLL_INTERVAL_MS,
} from './constants.js';
import { getHookProvider, isHarnessUserRecord } from './transcriptParser.js';

/** Text a user record carries that the harness wrote, not the user. */
const HARNESS_TEXT = /^\s*<(system-reminder|task-notification|bash-input|bash-stdout|bash-stderr)>/;

function clip(text: string): string {
  const t = text.trim();
  return t.length > CHAT_ENTRY_MAX_CHARS ? `${t.slice(0, CHAT_ENTRY_MAX_CHARS)}…` : t;
}

/** The chat entries one transcript line holds (none for most lines). */
export function chatEntriesOf(line: string): AgentChatEntry[] {
  let record: Record<string, unknown>;
  try {
    record = JSON.parse(line) as Record<string, unknown>;
  } catch {
    return [];
  }
  // A sub-agent's turns, written into its lead's transcript.
  if (record.isSidechain === true) return [];
  const message = record.message as { content?: unknown } | undefined;
  const content = message?.content ?? record.content;
  const entries: AgentChatEntry[] = [];
  const push = (kind: AgentChatEntry['kind'], text: string) => {
    const t = clip(text);
    if (t) entries.push({ kind, text: t });
  };

  if (record.type === 'user') {
    if (isHarnessUserRecord(record)) return [];
    if (typeof content === 'string') {
      if (!HARNESS_TEXT.test(content)) push('user', content);
    } else if (Array.isArray(content)) {
      for (const block of content as Array<{ type?: string; text?: unknown }>) {
        if (block?.type === 'text' && typeof block.text === 'string') {
          if (!HARNESS_TEXT.test(block.text)) push('user', block.text);
        }
      }
    }
  } else if (record.type === 'assistant' && Array.isArray(content)) {
    for (const block of content as Array<{
      type?: string;
      text?: unknown;
      name?: unknown;
      input?: unknown;
    }>) {
      if (block?.type === 'text' && typeof block.text === 'string') push('assistant', block.text);
      else if (block?.type === 'tool_use' && typeof block.name === 'string') {
        const status = getHookProvider()?.formatToolStatus(block.name, block.input);
        push('tool', status || block.name);
      }
    }
  }
  return entries;
}

type Send = (message: Record<string, unknown>) => void;

export class ChatWatch {
  private agentId: number | null = null;
  private file = '';
  private offset = 0;
  private partial = '';
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly store: AgentStateStore,
    private readonly send: Send,
  ) {}

  /** Watch this agent's chat (null stops). */
  watch(agentId: number | null): void {
    this.stop();
    if (agentId === null) return;
    if (!this.store.get(agentId)?.jsonlFile) {
      // No transcript of its own (yet): an empty chat, not an endless wait.
      this.send({ type: 'agentChat', id: agentId, reset: true, entries: [] });
      return;
    }
    this.agentId = agentId;
    this.open();
    this.timer = setInterval(() => this.poll(), CHAT_POLL_INTERVAL_MS);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.agentId = null;
  }

  /** Read the transcript's tail and send it as the whole chat. */
  private open(): void {
    const id = this.agentId;
    if (id === null) return;
    this.file = this.store.get(id)?.jsonlFile ?? '';
    this.partial = '';
    let entries: AgentChatEntry[] = [];
    try {
      const size = fs.statSync(this.file).size;
      const start = Math.max(0, size - CHAT_INITIAL_READ_BYTES);
      const text = this.read(start, size);
      this.offset = size;
      const lines = text.split('\n');
      if (start > 0) lines.shift(); // cut mid-line
      // An unfinished last line is read again, whole, by the next poll.
      this.offset -= Buffer.byteLength(lines.pop() ?? '');
      entries = lines.flatMap(chatEntriesOf).slice(-CHAT_INITIAL_ENTRIES);
    } catch {
      this.offset = 0;
    }
    this.send({ type: 'agentChat', id, reset: true, entries });
  }

  private poll(): void {
    const id = this.agentId;
    if (id === null) return;
    const agent = this.store.get(id);
    if (!agent) return this.stop();
    if (agent.jsonlFile !== this.file) return this.open();
    let size: number;
    try {
      size = fs.statSync(this.file).size;
    } catch {
      return;
    }
    if (size < this.offset) return this.open();
    if (size === this.offset) return;
    const text = this.partial + this.read(this.offset, size);
    this.offset = size;
    const lines = text.split('\n');
    this.partial = lines.pop() ?? '';
    const entries = lines.flatMap(chatEntriesOf);
    if (entries.length > 0) this.send({ type: 'agentChat', id, reset: false, entries });
  }

  private read(from: number, to: number): string {
    const fd = fs.openSync(this.file, 'r');
    try {
      const buf = Buffer.alloc(to - from);
      const n = fs.readSync(fd, buf, 0, buf.length, from);
      return buf.toString('utf-8', 0, n);
    } finally {
      fs.closeSync(fd);
    }
  }
}
