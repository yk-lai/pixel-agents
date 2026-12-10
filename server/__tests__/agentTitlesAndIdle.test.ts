/**
 * custom: which adopted agents leave the office (idle too long, or a /btw
 * side chat) and which stay (waiting on the user). Run with: npm test
 */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createAgentState } from '../src/agentState.js';
import { AgentStateStore } from '../src/agentStateStore.js';
import type { RetireFate } from '../src/agentTitlesAndIdle.js';
import { retireHiddenAndIdle } from '../src/agentTitlesAndIdle.js';
import { EXTERNAL_IDLE_HIDE_MS } from '../src/constants.js';
import { isSideChatTranscript } from '../src/providers/hook/claude/conversationTitle.js';

let dir: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'titles-idle-'));
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

/** A transcript of the given records, last modified at `mtimeMs`. */
function transcript(name: string, records: object[], mtimeMs = Date.now()): string {
  const file = path.join(dir, `${name}.jsonl`);
  fs.writeFileSync(file, records.map((r) => JSON.stringify(r)).join('\n') + '\n');
  fs.utimesSync(file, mtimeMs / 1000, mtimeMs / 1000);
  return file;
}

function storeWith(file: string, init: { permissionSent?: boolean; openTool?: boolean } = {}) {
  const store = new AgentStateStore();
  const agent = createAgentState({
    id: 1,
    sessionId: 's1',
    projectDir: dir,
    jsonlFile: file,
    isExternal: true,
    permissionSent: init.permissionSent ?? false,
  });
  if (init.openTool) agent.activeToolNames.set('toolu_1', 'AskUserQuestion');
  store.set(1, agent);
  return store;
}

function retired(store: AgentStateStore, now = Date.now()): Array<[number, RetireFate]> {
  const out: Array<[number, RetireFate]> = [];
  retireHiddenAndIdle(store, (id, fate) => out.push([id, fate]), now);
  return out;
}

describe('isSideChatTranscript', () => {
  it('is true only for a custom-title "btw: ..."', () => {
    const side = transcript('side', [{ type: 'custom-title', customTitle: 'btw: how long?' }]);
    expect(isSideChatTranscript(side)).toBe(true);
  });

  it('ignores a prompt or generated title starting with btw', () => {
    const prompt = transcript('prompt', [{ type: 'last-prompt', lastPrompt: 'btw: also fix X' }]);
    const ai = transcript('ai', [{ type: 'ai-title', aiTitle: 'btw: tests' }]);
    const loose = transcript('loose', [{ type: 'custom-title', customTitle: 'btw notes' }]);
    expect(isSideChatTranscript(prompt)).toBe(false);
    expect(isSideChatTranscript(ai)).toBe(false);
    expect(isSideChatTranscript(loose)).toBe(false);
  });
});

describe('retireHiddenAndIdle', () => {
  const old = Date.now() - EXTERNAL_IDLE_HIDE_MS - 60_000;

  it('forgets an agent idle past the limit (a restored one falls back to mtime)', () => {
    const file = transcript('idle', [{ type: 'user' }], old);
    expect(retired(storeWith(file))).toEqual([[1, 'forget']]);
  });

  it('keeps a recently active agent', () => {
    const file = transcript('fresh', [{ type: 'user' }]);
    expect(retired(storeWith(file))).toEqual([]);
  });

  it('keeps an idle agent waiting on an approval or with a tool open', () => {
    const file = transcript('waiting', [{ type: 'user' }], old);
    expect(retired(storeWith(file, { permissionSent: true }))).toEqual([]);
    expect(retired(storeWith(file, { openTool: true }))).toEqual([]);
  });

  it('dismisses a /btw side chat for good', () => {
    const file = transcript('btw', [{ type: 'custom-title', customTitle: 'btw: why?' }]);
    expect(retired(storeWith(file))).toEqual([[1, 'dismiss']]);
  });
});
