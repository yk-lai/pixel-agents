/** custom: user records Claude Code writes itself (a /compact's summary,
 *  meta notes, a local command's echo) must not start a turn. */

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { AgentStateStore } from '../src/agentStateStore.js';
import { claudeProvider } from '../src/providers/hook/claude/claude.js';
import {
  isHarnessUserRecord,
  processTranscriptLine,
  setHookProvider,
} from '../src/transcriptParser.js';
import type { AgentState } from '../src/types.js';

function agentAtRest(): AgentState {
  return {
    id: 1,
    sessionId: 's',
    isExternal: true,
    projectDir: '/test',
    jsonlFile: '/test/s.jsonl',
    fileOffset: 0,
    lineBuffer: '',
    activeToolIds: new Set(),
    activeToolStatuses: new Map(),
    activeToolNames: new Map(),
    activeSubagentToolIds: new Map(),
    activeSubagentToolNames: new Map(),
    backgroundSpawns: new Map(),
    isWaiting: true,
    turnActive: false,
    permissionSent: false,
    hadToolsInTurn: false,
    lastDataAt: 0,
    linesProcessed: 0,
    seenUnknownRecordTypes: new Set(),
    hookDelivered: true,
    contextTokens: 0,
    maxContextTokens: 200_000,
  } as unknown as AgentState;
}

const user = (content: unknown, extra: Record<string, unknown> = {}) =>
  JSON.stringify({ type: 'user', message: { role: 'user', content }, ...extra });

// The four user records a /compact writes (shapes from a real transcript).
const COMPACT_RECORDS = [
  user('The summarized conversation included ...', {
    isCompactSummary: true,
    isVisibleInTranscriptOnly: true,
  }),
  user('<local-command-caveat>The command below was run directly ...</local-command-caveat>', {
    isMeta: true,
  }),
  user('<command-name>/compact</command-name>\n<command-message>compact</command-message>'),
  user('<local-command-stdout>Compacted </local-command-stdout>'),
];

describe('harness-written user records', () => {
  let agents: AgentStateStore;
  let agent: AgentState;
  const timers = new Map<number, ReturnType<typeof setTimeout>>();
  const permissionTimers = new Map<number, ReturnType<typeof setTimeout>>();

  beforeEach(() => {
    setHookProvider(claudeProvider);
    agents = new AgentStateStore();
    agent = agentAtRest();
    agents.set(1, agent);
    vi.useFakeTimers();
    return () => vi.useRealTimers();
  });

  it('a /compact leaves an idle agent at rest', () => {
    for (const line of COMPACT_RECORDS)
      processTranscriptLine(1, line, agents, timers, permissionTimers);
    expect(agent.turnActive).toBe(false);
    expect(agent.isWaiting).toBe(true);
  });

  it('a typed prompt still starts a turn', () => {
    processTranscriptLine(1, user('please fix the build'), agents, timers, permissionTimers);
    expect(agent.turnActive).toBe(true);
    expect(agent.isWaiting).toBe(false);
  });

  it('recognises the shapes, string or text-block content', () => {
    for (const line of COMPACT_RECORDS) expect(isHarnessUserRecord(JSON.parse(line))).toBe(true);
    expect(
      isHarnessUserRecord({
        message: { content: [{ type: 'text', text: '<local-command-stdout>x' }] },
      }),
    ).toBe(true);
    expect(isHarnessUserRecord({ message: { content: 'what does <command-name> mean?' } })).toBe(
      false,
    );
    expect(isHarnessUserRecord({ message: { content: [{ type: 'text', text: 'hi' }] } })).toBe(
      false,
    );
  });
});
