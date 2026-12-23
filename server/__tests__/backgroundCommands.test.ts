/**
 * custom: which background commands (Bash, Monitor) an agent still has
 * running, and what the office is told. Run with: npm test
 */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { resendAgentActivity } from '../src/agentActivityResend.js';
import { checkBackgroundCommands } from '../src/agentBackground.js';
import { createAgentState } from '../src/agentState.js';
import { AgentStateStore } from '../src/agentStateStore.js';
import { backgroundCommands } from '../src/providers/hook/claude/backgroundCommands.js';

const SESSION = '01320252-4893-46d2-b0ac-4843c2122d27';
const PROCESS_START = Date.parse('2026-12-23T03:00:00Z');
const STARTED = '2026-12-23T05:14:58.138Z';
const NOW = Date.parse('2026-12-23T05:20:00Z');
const NO_SUCH_PID = 2 ** 30;

let root: string;
let file: string;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'background-'));
  fs.mkdirSync(path.join(root, 'projects', 'repo'), { recursive: true });
  fs.mkdirSync(path.join(root, 'sessions'));
  file = path.join(root, 'projects', 'repo', `${SESSION}.jsonl`);
  fs.writeFileSync(file, '');
  session(process.pid);
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

function session(pid: number, startedAt = PROCESS_START): void {
  fs.writeFileSync(
    path.join(root, 'sessions', 'cli.json'),
    JSON.stringify({ pid, sessionId: SESSION, startedAt }),
  );
}

function append(...records: object[]): void {
  fs.appendFileSync(file, records.map((r) => JSON.stringify(r) + '\n').join(''));
}

function call(id: string, name: string, input: object): object {
  return {
    type: 'assistant',
    message: { content: [{ type: 'tool_use', id, name, input }] },
  };
}

function result(id: string, toolUseResult: object, timestamp = STARTED): object {
  return {
    type: 'user',
    timestamp,
    message: { content: [{ type: 'tool_result', tool_use_id: id, content: 'ok' }] },
    toolUseResult,
  };
}

function notice(taskId: string, status?: string) {
  const body = status ? `<status>${status}</status>` : '<event>tick</event>';
  return {
    type: 'queue-operation',
    operation: 'enqueue',
    content: `<task-notification>\n<task-id>${taskId}</task-id>\n${body}\n</task-notification>`,
  };
}

function startBash(taskId: string, description = 'Run the bench', timestamp = STARTED): void {
  append(
    call(`toolu_${taskId}`, 'Bash', { command: 'sleep 9', description, run_in_background: true }),
    result(`toolu_${taskId}`, { backgroundTaskId: taskId }, timestamp),
  );
}

const labels = (now = NOW) => backgroundCommands(file, now).map((c) => c.label);

describe('backgroundCommands', () => {
  it('lists a running command until its completion notice', () => {
    startBash('b1');
    expect(backgroundCommands(file, NOW)).toEqual([
      { label: 'Run the bench', startedAt: Date.parse(STARTED) },
    ]);
    append(notice('b1', 'completed'));
    expect(labels()).toEqual([]);
  });

  it('ignores a foreground command', () => {
    append(call('t', 'Bash', { command: 'ls' }), result('t', { stdout: '' }));
    expect(labels()).toEqual([]);
  });

  it('ends one on a failure, on TaskStop, and on a notice in a user record', () => {
    for (const id of ['b1', 'b2', 'b3', 'b4']) startBash(id, id);
    append(notice('b1', 'failed'));
    append(call('stop', 'TaskStop', { task_id: 'b2' }), result('stop', { task_id: 'b2' }));
    append({ type: 'user', message: { content: notice('b3', 'stopped').content } });
    expect(labels()).toEqual(['b4']);
  });

  it('keeps a Monitor through its events, until its time limit', () => {
    append(
      call('m', 'Monitor', { description: 'CI checks' }),
      result('m', { taskId: 'm1', timeoutMs: 600_000, persistent: false }),
      notice('m1'),
    );
    expect(labels()).toEqual(['CI checks']);
    expect(labels(Date.parse(STARTED) + 600_000)).toEqual([]);
  });

  it('keeps a Monitor whose output contains a status tag', () => {
    append(
      call('m', 'Monitor', { description: 'CI checks' }),
      result('m', { taskId: 'm1', timeoutMs: 600_000, persistent: false }),
      {
        type: 'queue-operation',
        operation: 'enqueue',
        content:
          '<task-notification><task-id>m1</task-id><event><status>pending</status></event></task-notification>',
      },
    );
    expect(labels()).toEqual(['CI checks']);
  });

  it('ignores a completion notice quoted in an event or in a message', () => {
    startBash('b1');
    const quoted = notice('b1', 'completed').content;
    append(
      {
        type: 'queue-operation',
        operation: 'enqueue',
        content: `<task-notification>\n<task-id>m1</task-id>\n<summary>Log</summary>\n<event>${quoted}</event>\n</task-notification>`,
      },
      { type: 'user', message: { role: 'user', content: `why did I get ${quoted}?` } },
    );
    expect(labels()).toHaveLength(1);
  });

  it('ends a command whose notice is only an attachment', () => {
    startBash('b1');
    append({
      type: 'attachment',
      attachment: { type: 'queued_command', prompt: notice('b1', 'completed').content },
    });
    expect(labels()).toEqual([]);
  });

  it('ignores a start written after its own end', () => {
    append(notice('b1', 'completed'));
    startBash('b1');
    expect(labels()).toEqual([]);
  });

  it('survives a transcript it cannot read', () => {
    expect(backgroundCommands(path.dirname(file), NOW)).toEqual([]);
  });

  it('keeps a persistent Monitor past its time limit', () => {
    append(
      call('m', 'Monitor', { description: 'CI checks' }),
      result('m', { taskId: 'm1', timeoutMs: 1000, persistent: true }),
    );
    expect(labels()).toEqual(['CI checks']);
  });

  it('drops a command whose CLI process is gone, or restarted since', () => {
    startBash('b1');
    session(NO_SUCH_PID);
    expect(labels()).toEqual([]);
    session(process.pid, Date.parse(STARTED) + 1);
    expect(labels()).toEqual([]);
    startBash('b2', 'After the restart', '2026-12-23T05:16:00Z');
    expect(labels()).toEqual(['After the restart']);
  });

  it('reads a record written in two parts once it is whole', () => {
    startBash('b1');
    const line = JSON.stringify(notice('b1', 'completed')) + '\n';
    fs.appendFileSync(file, line.slice(0, 40));
    expect(labels()).toEqual(['Run the bench']);
    fs.appendFileSync(file, line.slice(40));
    expect(labels()).toEqual([]);
  });

  it('starts over when the transcript was replaced by a shorter one', () => {
    startBash('b1', 'A long description of the first command');
    expect(labels()).toHaveLength(1);
    fs.writeFileSync(file, '');
    expect(labels()).toEqual([]);
  });
});

function storeWithAgent(): AgentStateStore {
  const store = new AgentStateStore();
  store.set(
    7,
    createAgentState({
      id: 7,
      sessionId: SESSION,
      projectDir: path.dirname(file),
      jsonlFile: file,
      isExternal: true,
    }),
  );
  return store;
}

/** The background lists a connecting client is sent. */
function replayed(store: AgentStateStore): unknown[] {
  const sent: Array<Record<string, unknown>> = [];
  resendAgentActivity((message) => sent.push(message), store);
  return sent.filter((message) => message.type === 'agentBackground');
}

describe('what the office is told', () => {
  it('broadcasts changes only, and replays the current list on connect', () => {
    const store = storeWithAgent();
    const broadcast = vi.spyOn(store, 'broadcast');
    startBash('b1');
    checkBackgroundCommands(store);
    checkBackgroundCommands(store);
    const running = {
      type: 'agentBackground',
      id: 7,
      commands: [{ label: 'Run the bench', startedAt: Date.parse(STARTED) }],
    };
    expect(broadcast.mock.calls).toEqual([[running]]);
    expect(replayed(store)).toEqual([running]);

    append(notice('b1', 'completed'));
    checkBackgroundCommands(store);
    expect(broadcast).toHaveBeenLastCalledWith({ ...running, commands: [] });
    expect(replayed(store)).toEqual([{ ...running, commands: [] }]);
  });

  it('clears the list of an agent that becomes a teammate', () => {
    const store = storeWithAgent();
    startBash('b1');
    checkBackgroundCommands(store);
    expect(store.get(7)!.backgroundCommands).toHaveLength(1);
    store.get(7)!.leadAgentId = 1;
    checkBackgroundCommands(store);
    expect(replayed(store)).toEqual([{ type: 'agentBackground', id: 7, commands: [] }]);
  });
});
