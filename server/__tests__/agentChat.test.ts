/** custom: the chat panel's feed (agentChat.ts). */

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { chatEntriesOf, ChatWatch } from '../src/agentChat.js';
import { AgentStateStore } from '../src/agentStateStore.js';
import { CHAT_POLL_INTERVAL_MS } from '../src/constants.js';
import { claudeProvider } from '../src/providers/hook/claude/claude.js';
import { setHookProvider } from '../src/transcriptParser.js';
import type { AgentState } from '../src/types.js';

const line = (o: unknown) => JSON.stringify(o) + '\n';
const userText = (content: unknown, extra = {}) =>
  line({ type: 'user', message: { role: 'user', content }, ...extra });
const assistant = (content: unknown[], extra = {}) =>
  line({ type: 'assistant', message: { content }, ...extra });

describe('chatEntriesOf', () => {
  beforeEach(() => setHookProvider(claudeProvider));

  it('reads prompts, replies and tool calls', () => {
    expect(chatEntriesOf(userText('fix the build'))).toEqual([
      { kind: 'user', text: 'fix the build' },
    ]);
    expect(
      chatEntriesOf(
        assistant([
          { type: 'thinking', thinking: 'hmm' },
          { type: 'text', text: 'On it.' },
          {
            type: 'tool_use',
            id: 't1',
            name: 'Bash',
            input: { command: 'npm test', description: 'Run tests' },
          },
        ]),
      ),
    ).toEqual([
      { kind: 'assistant', text: 'On it.' },
      { kind: 'tool', text: expect.stringContaining('Run tests') },
    ]);
  });

  it('skips tool results, sidechains, harness records and junk', () => {
    expect(
      chatEntriesOf(userText([{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }])),
    ).toEqual([]);
    expect(
      chatEntriesOf(assistant([{ type: 'text', text: 'sub' }], { isSidechain: true })),
    ).toEqual([]);
    expect(chatEntriesOf(userText('summary', { isCompactSummary: true }))).toEqual([]);
    expect(chatEntriesOf(userText('<local-command-stdout>x</local-command-stdout>'))).toEqual([]);
    expect(chatEntriesOf(userText('<system-reminder>x</system-reminder>'))).toEqual([]);
    expect(chatEntriesOf('not json')).toEqual([]);
  });
});

describe('ChatWatch', () => {
  let dir: string;
  let file: string;
  let store: AgentStateStore;
  let sent: Array<Record<string, unknown>>;

  beforeEach(() => {
    setHookProvider(claudeProvider);
    vi.useFakeTimers();
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chat-'));
    file = path.join(dir, 's.jsonl');
    fs.writeFileSync(file, userText('hello') + assistant([{ type: 'text', text: 'hi' }]));
    store = new AgentStateStore();
    store.set(1, { id: 1, jsonlFile: file } as unknown as AgentState);
    sent = [];
  });
  afterEach(() => {
    vi.useRealTimers();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('sends the chat, then each new entry, and ignores a half-written line', () => {
    const watch = new ChatWatch(store, (m) => sent.push(m));
    watch.watch(1);
    expect(sent).toEqual([
      {
        type: 'agentChat',
        id: 1,
        reset: true,
        entries: [
          { kind: 'user', text: 'hello' },
          { kind: 'assistant', text: 'hi' },
        ],
      },
    ]);

    const next = userText('again');
    fs.appendFileSync(file, next.slice(0, 10));
    vi.advanceTimersByTime(CHAT_POLL_INTERVAL_MS);
    expect(sent).toHaveLength(1);
    fs.appendFileSync(file, next.slice(10));
    vi.advanceTimersByTime(CHAT_POLL_INTERVAL_MS);
    expect(sent[1]).toEqual({
      type: 'agentChat',
      id: 1,
      reset: false,
      entries: [{ kind: 'user', text: 'again' }],
    });

    watch.stop();
    fs.appendFileSync(file, userText('later'));
    vi.advanceTimersByTime(CHAT_POLL_INTERVAL_MS * 3);
    expect(sent).toHaveLength(2);
  });

  it('starts over on a new transcript and answers an agent without one', () => {
    const watch = new ChatWatch(store, (m) => sent.push(m));
    watch.watch(1);
    const fresh = path.join(dir, 'new.jsonl');
    fs.writeFileSync(fresh, userText('after clear'));
    store.set(1, { id: 1, jsonlFile: fresh } as unknown as AgentState);
    vi.advanceTimersByTime(CHAT_POLL_INTERVAL_MS);
    expect(sent.at(-1)).toMatchObject({
      reset: true,
      entries: [{ kind: 'user', text: 'after clear' }],
    });

    store.set(2, { id: 2 } as unknown as AgentState);
    watch.watch(2);
    expect(sent.at(-1)).toEqual({ type: 'agentChat', id: 2, reset: true, entries: [] });
    watch.stop();
  });

  it('answers an id the server does not run with an empty chat', () => {
    const watch = new ChatWatch(store, (m) => sent.push(m));
    watch.watch(-4);
    expect(sent).toEqual([{ type: 'agentChat', id: -4, reset: true, entries: [] }]);
  });

  it('survives a transcript that disappears between polls', () => {
    const watch = new ChatWatch(store, (m) => sent.push(m));
    watch.watch(1);
    fs.rmSync(file);
    expect(() => vi.advanceTimersByTime(CHAT_POLL_INTERVAL_MS * 2)).not.toThrow();
    watch.stop();
  });

  it('reads back past a huge last record to find the chat', () => {
    fs.appendFileSync(
      file,
      userText([{ type: 'tool_result', tool_use_id: 't', content: 'x'.repeat(2 * 1024 * 1024) }]),
    );
    const watch = new ChatWatch(store, (m) => sent.push(m));
    watch.watch(1);
    expect(sent).toEqual([
      expect.objectContaining({
        reset: true,
        entries: [
          { kind: 'user', text: 'hello' },
          { kind: 'assistant', text: 'hi' },
        ],
      }),
    ]);
    watch.stop();
  });

  it('retries an unreadable transcript without resetting the chat every tick', () => {
    const missing = path.join(dir, 'later.jsonl');
    store.set(5, { id: 5, jsonlFile: missing } as unknown as AgentState);
    const watch = new ChatWatch(store, (m) => sent.push(m));
    watch.watch(5);
    vi.advanceTimersByTime(CHAT_POLL_INTERVAL_MS * 3);
    expect(sent).toEqual([{ type: 'agentChat', id: 5, reset: true, entries: [] }]);
    fs.writeFileSync(missing, userText('first'));
    vi.advanceTimersByTime(CHAT_POLL_INTERVAL_MS);
    expect(sent.at(-1)).toMatchObject({ reset: true, entries: [{ text: 'first' }] });
    watch.stop();
  });

  it('picks up a transcript attached after the panel opened', () => {
    store.set(2, { id: 2 } as unknown as AgentState);
    const watch = new ChatWatch(store, (m) => sent.push(m));
    watch.watch(2);
    expect(sent).toEqual([{ type: 'agentChat', id: 2, reset: true, entries: [] }]);
    vi.advanceTimersByTime(CHAT_POLL_INTERVAL_MS * 2);
    expect(sent).toHaveLength(1);
    store.set(2, { id: 2, jsonlFile: file } as unknown as AgentState);
    vi.advanceTimersByTime(CHAT_POLL_INTERVAL_MS);
    expect(sent.at(-1)).toMatchObject({
      id: 2,
      reset: true,
      entries: [{ text: 'hello' }, { text: 'hi' }],
    });
    watch.stop();
  });

  it("shows a teammate's own all-sidechain transcript, but not a lead's sub-agents", () => {
    const mate = path.join(dir, 'agent-x.jsonl');
    fs.writeFileSync(mate, userText('task', { isSidechain: true }));
    store.set(3, { id: 3, jsonlFile: mate } as unknown as AgentState);
    const watch = new ChatWatch(store, (m) => sent.push(m));
    watch.watch(3);
    expect(sent.at(-1)).toMatchObject({ entries: [{ kind: 'user', text: 'task' }] });
    fs.appendFileSync(mate, assistant([{ type: 'text', text: 'done' }], { isSidechain: true }));
    vi.advanceTimersByTime(CHAT_POLL_INTERVAL_MS);
    expect(sent.at(-1)).toMatchObject({
      reset: false,
      entries: [{ kind: 'assistant', text: 'done' }],
    });

    watch.watch(1);
    fs.appendFileSync(file, assistant([{ type: 'text', text: 'sub' }], { isSidechain: true }));
    fs.appendFileSync(file, assistant([{ type: 'text', text: 'lead' }]));
    vi.advanceTimersByTime(CHAT_POLL_INTERVAL_MS);
    expect(sent.at(-1)).toMatchObject({ reset: false, entries: [{ text: 'lead' }] });
    watch.stop();
  });

  it('keeps a character whole when a poll cuts it in two', () => {
    const watch = new ChatWatch(store, (m) => sent.push(m));
    watch.watch(1);
    const bytes = Buffer.from(userText('héllo 你好'));
    const cut = bytes.indexOf(Buffer.from('你')) + 1;
    fs.appendFileSync(file, bytes.subarray(0, cut));
    vi.advanceTimersByTime(CHAT_POLL_INTERVAL_MS);
    fs.appendFileSync(file, bytes.subarray(cut));
    vi.advanceTimersByTime(CHAT_POLL_INTERVAL_MS);
    expect(sent.at(-1)).toMatchObject({ reset: false, entries: [{ text: 'héllo 你好' }] });
    watch.stop();
  });
});

describe('chat entry times', () => {
  beforeEach(() => setHookProvider(claudeProvider));

  it('carries the record timestamp, and none when the record has none', () => {
    const at = '2026-12-11T07:03:51.694Z';
    expect(
      chatEntriesOf(JSON.stringify({ type: 'user', timestamp: at, message: { content: 'hi' } })),
    ).toEqual([{ kind: 'user', text: 'hi', at }]);
    expect(chatEntriesOf(JSON.stringify({ type: 'user', message: { content: 'hi' } }))).toEqual([
      { kind: 'user', text: 'hi' },
    ]);
  });
});
