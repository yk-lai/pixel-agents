import * as fs from 'fs';
import * as path from 'path';

import { isRecord } from '../../../../../core/src/isRecord.js';
import type { BackgroundCommand } from '../../../../../core/src/messages.js';
import { BACKGROUND_COMMAND_LABEL_MAX_CHARS, TRANSCRIPT_READ_CHUNK_BYTES } from './constants.js';

/** A command left running, by its task id. `expiresAt`: a Monitor's time limit. */
interface OpenCommand extends BackgroundCommand {
  expiresAt?: number;
}

/** What one transcript has said so far, and how far it was read. */
interface TranscriptState {
  offset: number;
  open: Map<string, OpenCommand>;
  /** Task ids that ended: a start can be written after its own end. */
  ended: Set<string>;
  /** Labels of the calls that may leave a command running, by tool id. */
  callLabels: Map<string, string>;
}

const states = new Map<string, TranscriptState>();

/** A line without one of these can't start or end a background command. */
const RELEVANT = [
  '"name":"Bash"',
  '"name":"Monitor"',
  '"backgroundTaskId"',
  '"timeoutMs"',
  '"task_id"',
  '<task-notification>',
];

/**
 * custom: the commands (background Bash, Monitor) a session left running, oldest
 * first. The transcript says when one starts and, usually, ends; one whose
 * CLI process is gone or was restarted since died with it, unannounced.
 * Only what was appended since the last call is read.
 */
export function backgroundCommands(
  transcriptPath: string,
  now: number = Date.now(),
): BackgroundCommand[] {
  const open = readAppended(transcriptPath).open;
  for (const [id, command] of open) {
    if (command.expiresAt !== undefined && command.expiresAt <= now) open.delete(id);
  }
  if (open.size === 0) return [];
  const processStartedAt = sessionProcessStartedAt(transcriptPath);
  if (processStartedAt === undefined) return [];
  return [...open.values()]
    .filter((command) => command.startedAt >= processStartedAt)
    .map(({ label, startedAt }) => ({ label, startedAt }));
}

function readAppended(transcriptPath: string): TranscriptState {
  let state = states.get(transcriptPath);
  let fd: number;
  try {
    fd = fs.openSync(transcriptPath, 'r');
  } catch {
    states.delete(transcriptPath);
    return emptyState();
  }
  try {
    const size = fs.fstatSync(fd).size;
    if (!state || size < state.offset) state = emptyState();
    states.set(transcriptPath, state);
    let rest = Buffer.alloc(0);
    let position = state.offset;
    while (position < size) {
      const chunk = Buffer.alloc(Math.min(TRANSCRIPT_READ_CHUNK_BYTES, size - position));
      const read = fs.readSync(fd, chunk, 0, chunk.length, position);
      if (read === 0) break;
      position += read;
      const text = Buffer.concat([rest, chunk.subarray(0, read)]);
      const end = text.lastIndexOf('\n') + 1;
      for (const line of text.toString('utf8', 0, end).split('\n')) applyLine(state, line);
      state.offset += end;
      rest = text.subarray(end);
    }
    return state;
  } catch {
    return state ?? emptyState();
  } finally {
    fs.closeSync(fd);
  }
}

function emptyState(): TranscriptState {
  return { offset: 0, open: new Map(), ended: new Set(), callLabels: new Map() };
}

function applyLine(state: TranscriptState, line: string): void {
  if (!RELEVANT.some((marker) => line.includes(marker))) return;
  let record: unknown;
  try {
    record = JSON.parse(line);
  } catch {
    return;
  }
  if (!isRecord(record)) return;
  const content = isRecord(record.message) ? record.message.content : undefined;
  if (record.type === 'assistant') noteCalls(state, content);
  else if (record.type === 'user') {
    applyResult(state, record, content);
    endNotified(state, content);
  } else if (record.type === 'queue-operation' && record.operation === 'enqueue') {
    endNotified(state, record.content);
  } else if (record.type === 'attachment' && isRecord(record.attachment)) {
    endNotified(state, record.attachment.prompt);
  }
}

function noteCalls(state: TranscriptState, content: unknown): void {
  for (const block of blocksOf(content)) {
    if (block.type !== 'tool_use' || typeof block.id !== 'string') continue;
    if (block.name !== 'Bash' && block.name !== 'Monitor') continue;
    const input = isRecord(block.input) ? block.input : {};
    const label = [input.description, input.command].find(
      (text): text is string => typeof text === 'string' && text.trim() !== '',
    );
    if (label) state.callLabels.set(block.id, clip(label));
  }
}

/** A tool result starts a command (`backgroundTaskId`, or a Monitor's `taskId`
 *  with its `timeoutMs`) or, from TaskStop, ends one (`task_id`). */
function applyResult(
  state: TranscriptState,
  record: Record<string, unknown>,
  content: unknown,
): void {
  const callId = blocksOf(content).find((block) => block.type === 'tool_result')?.tool_use_id;
  if (typeof callId !== 'string') return;
  const label = state.callLabels.get(callId) ?? 'Background command';
  state.callLabels.delete(callId);
  const result = record.toolUseResult;
  const startedAt = typeof record.timestamp === 'string' ? Date.parse(record.timestamp) : NaN;
  if (!isRecord(result) || Number.isNaN(startedAt)) return;
  if (typeof result.backgroundTaskId === 'string') {
    start(state, result.backgroundTaskId, { label, startedAt });
  } else if (typeof result.taskId === 'string' && typeof result.timeoutMs === 'number') {
    const expiresAt = result.persistent === true ? undefined : startedAt + result.timeoutMs;
    start(state, result.taskId, { label, startedAt, expiresAt });
  } else if (typeof result.task_id === 'string') {
    end(state, result.task_id);
  }
}

function start(state: TranscriptState, taskId: string, command: OpenCommand): void {
  if (!state.ended.has(taskId)) state.open.set(taskId, command);
}

function end(state: TranscriptState, taskId: string): void {
  state.open.delete(taskId);
  state.ended.add(taskId);
}

/** End the commands a completion notice names. A notice is a text of its own;
 *  only its header is read, as what follows (`<summary>`, `<event>`, `<result>`)
 *  is free text that may quote another notice. A Monitor's event is a notice
 *  without a `<status>`: it ends nothing. */
function endNotified(state: TranscriptState, content: unknown): void {
  const texts = typeof content === 'string' ? [content] : blocksOf(content).map((b) => b.text);
  for (const text of texts) {
    if (typeof text !== 'string' || !text.trimStart().startsWith('<task-notification>')) continue;
    const header = text.split(/<(?:summary|event|result)>/, 1)[0];
    if (!header.includes('<status>')) continue;
    for (const [, id] of header.matchAll(/<task-id>(.*?)<\/task-id>/g)) end(state, id);
  }
}

function blocksOf(content: unknown): Array<Record<string, unknown>> {
  return Array.isArray(content) ? content.filter(isRecord) : [];
}

/** When the live CLI process running a transcript's session started, or
 *  undefined when none is. Claude Code keeps one `sessions/<pid>.json` per process, beside
 *  the `projects/` folder its transcripts are in. */
function sessionProcessStartedAt(transcriptPath: string): number | undefined {
  const sessionId = path.basename(transcriptPath, '.jsonl');
  const dir = path.join(path.dirname(transcriptPath), '..', '..', 'sessions');
  let names: string[];
  try {
    names = fs.readdirSync(dir).filter((name) => name.endsWith('.json'));
  } catch {
    return undefined;
  }
  let latest: number | undefined;
  for (const name of names) {
    let session: unknown;
    try {
      session = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
    } catch {
      continue;
    }
    if (!isRecord(session) || session.sessionId !== sessionId) continue;
    const { pid, startedAt } = session;
    if (typeof pid !== 'number' || typeof startedAt !== 'number' || !isAlive(pid)) continue;
    latest = Math.max(latest ?? 0, startedAt);
  }
  return latest;
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

function clip(text: string): string {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length > BACKGROUND_COMMAND_LABEL_MAX_CHARS
    ? `${line.slice(0, BACKGROUND_COMMAND_LABEL_MAX_CHARS - 1)}…`
    : line;
}
