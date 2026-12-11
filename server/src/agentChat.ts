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
  CHAT_INITIAL_MAX_READ_BYTES,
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

/** A transcript line as a record (null for junk). */
function parseRecord(line: string): Record<string, unknown> | null {
  try {
    const record = JSON.parse(line) as unknown;
    return record && typeof record === 'object' ? (record as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** A turn of the transcript's own agent, not a sub-agent's (sidechain). */
function isMainChain(record: Record<string, unknown> | null): boolean {
  return (
    record !== null &&
    (record.type === 'user' || record.type === 'assistant') &&
    record.isSidechain !== true
  );
}

/**
 * The chat entries one transcript line holds (none for most lines).
 * Sidechain lines are a sub-agent's turns written into its lead's transcript
 * and are skipped, unless `keepSidechain`: a teammate's own transcript is
 * sidechain top to bottom.
 */
export function chatEntriesOf(line: string, keepSidechain = false): AgentChatEntry[] {
  return entriesOfRecord(parseRecord(line), keepSidechain);
}

function entriesOfRecord(
  record: Record<string, unknown> | null,
  keepSidechain: boolean,
): AgentChatEntry[] {
  if (record === null) return [];
  if (record.isSidechain === true && !keepSidechain) return [];
  const message = record.message as { content?: unknown } | undefined;
  const content = message?.content ?? record.content;
  const entries: AgentChatEntry[] = [];
  const at = typeof record.timestamp === 'string' ? record.timestamp : undefined;
  const push = (kind: AgentChatEntry['kind'], text: string) => {
    const t = clip(text);
    if (t) entries.push(at ? { kind, text: t, at } : { kind, text: t });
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

const NEWLINE = 0x0a;

export class ChatWatch {
  private agentId: number | null = null;
  private file = '';
  private offset = 0;
  /** The unfinished last line's bytes (kept raw: a read may end mid-character). */
  private partial: Buffer = Buffer.alloc(0);
  /** Latched once the transcript shows a main-chain turn: from then on its
   *  sidechain lines are sub-agents' (the contextUsage rule). */
  private sawMainChain = false;
  /** The last open() could not read the file: the next poll tries again. */
  private retry = false;
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly store: AgentStateStore,
    private readonly send: Send,
  ) {}

  /** Watch this agent's chat (null stops). */
  watch(agentId: number | null): void {
    this.stop();
    if (agentId === null) return;
    if (!this.store.get(agentId)) {
      // Not an agent this server runs (gone, or a sub-agent): an empty chat,
      // not an endless "Loading…".
      this.send({ type: 'agentChat', id: agentId, reset: true, entries: [] });
      return;
    }
    this.agentId = agentId;
    this.file = '';
    this.retry = false;
    // An agent with no transcript yet gets an empty chat now and its
    // transcript once one is attached (poll notices the change).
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
    const agent = this.store.get(id);
    const previous = this.file;
    this.file = agent?.jsonlFile ?? '';
    if (this.file !== previous) this.retry = false; // a new file's failure is news
    this.partial = Buffer.alloc(0);
    this.sawMainChain = false;
    this.offset = 0;
    let entries: AgentChatEntry[] = [];
    if (this.file) {
      try {
        entries = this.readTail(agent?.sawMainChainUsage === true);
        this.retry = false;
      } catch {
        // Unreadable for now (not created yet, locked): the next poll opens it
        // again, with a tail read. Only the first failure is announced, so the
        // panel isn't reset every second while it lasts.
        this.offset = 0;
        this.partial = Buffer.alloc(0);
        const announced = this.retry;
        this.retry = true;
        if (announced) return;
      }
    } else {
      this.retry = false;
    }
    this.send({ type: 'agentChat', id, reset: true, entries });
  }

  private poll(): void {
    const id = this.agentId;
    if (id === null) return;
    const agent = this.store.get(id);
    if (!agent) return this.stop();
    if ((agent.jsonlFile ?? '') !== this.file || this.retry) return this.open();
    if (!this.file) return;
    let size: number;
    let buf: Buffer;
    try {
      size = fs.statSync(this.file).size;
      if (size < this.offset) return this.open();
      if (size === this.offset) return;
      buf = this.read(this.offset, size);
    } catch {
      return; // gone or locked for now: try again next tick (a timer must never throw)
    }
    this.offset += buf.length;
    const entries: AgentChatEntry[] = [];
    for (const record of this.takeLines(Buffer.concat([this.partial, buf])).map(parseRecord)) {
      if (isMainChain(record) || agent.sawMainChainUsage === true) this.sawMainChain = true;
      entries.push(...entriesOfRecord(record, !this.sawMainChain));
    }
    if (entries.length > 0) this.send({ type: 'agentChat', id, reset: false, entries });
  }

  /**
   * The chat at the transcript's end: its last CHAT_INITIAL_ENTRIES entries,
   * read from a window that grows until it holds that many, reaches the
   * file's start, or reaches CHAT_INITIAL_MAX_READ_BYTES (a few huge records,
   * a pasted image's tool result, must not hide the chat before them).
   * Sets offset and partial for the polls that follow. Throws if unreadable.
   */
  private readTail(mainChainLatched: boolean): AgentChatEntry[] {
    const size = fs.statSync(this.file).size;
    for (let window = CHAT_INITIAL_READ_BYTES; ; window *= 4) {
      // One byte before the window, so a window that starts on a line
      // boundary keeps that line.
      const start = Math.max(0, size - window - 1);
      let buf = this.read(start, size);
      this.offset = start + buf.length;
      if (start > 0) {
        // Skip to the first whole line (the cut one is only ever the oldest).
        const nl = buf.indexOf(NEWLINE);
        buf = nl === -1 ? Buffer.alloc(0) : buf.subarray(nl + 1);
      }
      const records = this.takeLines(buf).map(parseRecord);
      // The runtime's whole-file latch too: the window may hold only a lead's
      // sub-agent turns.
      this.sawMainChain = mainChainLatched || records.some(isMainChain);
      const entries = records.flatMap((r) => entriesOfRecord(r, !this.sawMainChain));
      if (
        entries.length >= CHAT_INITIAL_ENTRIES ||
        start === 0 ||
        window >= CHAT_INITIAL_MAX_READ_BYTES
      ) {
        return entries.slice(-CHAT_INITIAL_ENTRIES);
      }
    }
  }

  /** The whole lines in `buf`, decoded; the unfinished rest is kept in `partial`. */
  private takeLines(buf: Buffer): string[] {
    const end = buf.lastIndexOf(NEWLINE);
    this.partial = Buffer.from(buf.subarray(end + 1));
    if (end === -1) return [];
    return buf.toString('utf-8', 0, end).split('\n');
  }

  private read(from: number, to: number): Buffer {
    const fd = fs.openSync(this.file, 'r');
    try {
      const buf = Buffer.alloc(to - from);
      const n = fs.readSync(fd, buf, 0, buf.length, from);
      return buf.subarray(0, n);
    } finally {
      fs.closeSync(fd);
    }
  }
}
