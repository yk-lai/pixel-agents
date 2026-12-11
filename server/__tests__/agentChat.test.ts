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
  afterEach(() => vi.useRealTimers());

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
});
