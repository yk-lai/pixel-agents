/**
 * Two local tweaks to the office, run on one timer:
 *
 * 1. Titles: each agent is labelled with its conversation's title (the
 *    provider's `conversationTitle`: /rename, else the generated title, else
 *    the last prompt) instead of its Directory name. Sent as `agentTitle`
 *    every tick and on connect (agentTitleMessages), so a client that joined
 *    late, or a character created after a tick, gets it without a change.
 *
 * 2. Idle hiding: an adopted (external) agent whose transcript has had no new
 *    data for EXTERNAL_IDLE_HIDE_MS leaves the office. It leaves the way a
 *    SessionEnd takes it (teammates, background spawns, session route), but
 *    without the dismissal cooldown, and its transcript is forgotten, so the
 *    external scan or its next hook event adopts it again as soon as it acts.
 *    Agents launched from the office (with a terminal) are never hidden.
 *
 * 3. /btw side chats: a session titled "btw: …" is a desktop-app side chat.
 *    adoptExternalSession refuses it (isSideChatTranscript), and one adopted
 *    before its title was written is hidden on the next tick for good
 *    (permanently dismissed, kept known, so no scan or hook brings it back).
 */

import * as fs from 'fs';

import type { AgentStateStore } from './agentStateStore.js';
import { EXTERNAL_IDLE_HIDE_MS } from './constants.js';
import { claudeProvider, hookProviderById } from './providers/index.js';
import type { AgentState } from './types.js';

/** Title per transcript, re-read only when the file's size or mtime moves. */
const titleCache = new Map<string, { size: number; mtimeMs: number; title: string | undefined }>();

function statOf(file: string): fs.Stats | null {
  try {
    return fs.statSync(file);
  } catch {
    return null;
  }
}

/** The conversation title of a transcript, or undefined. */
function titleOfFile(file: string, stat: fs.Stats | null, providerId?: string): string | undefined {
  if (!file || !stat) return undefined;
  const cached = titleCache.get(file);
  if (cached && cached.size === stat.size && cached.mtimeMs === stat.mtimeMs) return cached.title;
  const provider = hookProviderById(providerId) ?? claudeProvider;
  const title = provider.conversationTitle?.(file);
  titleCache.set(file, { size: stat.size, mtimeMs: stat.mtimeMs, title });
  return title;
}

function titleOf(agent: AgentState, stat: fs.Stats | null): string | undefined {
  return titleOfFile(agent.jsonlFile, stat, agent.providerId);
}

/** A /btw side chat: the desktop app forks the conversation and titles the
 *  fork "btw: <question>". There is no other marker in the transcript. */
const SIDE_CHAT_TITLE = /^btw\b/i;

function isSideChatTitle(title: string | undefined): boolean {
  return title !== undefined && SIDE_CHAT_TITLE.test(title.trim());
}

/** Whether a transcript is a /btw side chat, which the office never shows. */
export function isSideChatTranscript(file: string): boolean {
  return isSideChatTitle(titleOfFile(file, statOf(file)));
}

/** Main agents only: teammates carry their own name label and leave with their lead. */
function isMainAgent(agent: AgentState): boolean {
  return agent.leadAgentId === undefined;
}

/** One `agentTitle` message per titled main agent. */
export function agentTitleMessages(
  store: AgentStateStore,
): Array<{ type: 'agentTitle'; id: number; title: string }> {
  const messages: Array<{ type: 'agentTitle'; id: number; title: string }> = [];
  for (const [id, agent] of store) {
    if (!isMainAgent(agent)) continue;
    const title = titleOf(agent, agent.jsonlFile ? statOf(agent.jsonlFile) : null);
    if (title) messages.push({ type: 'agentTitle', id, title });
  }
  return messages;
}

/** One tick: hide /btw side chats and idle external agents, then broadcast
 *  the titles of those left. */
export function checkTitlesAndIdle(
  store: AgentStateStore,
  retireIdleAgent: (id: number) => void,
  hideSideChatAgent: (id: number) => void,
  now: number = Date.now(),
): void {
  // A side chat adopted before the desktop app wrote its "btw:" title.
  const sideChats: number[] = [];
  for (const [id, agent] of store) {
    if (!agent.isExternal || !isMainAgent(agent) || !agent.jsonlFile) continue;
    if (isSideChatTitle(titleOf(agent, statOf(agent.jsonlFile)))) sideChats.push(id);
  }
  for (const id of sideChats) {
    console.log(`[Pixel Agents] Agent ${id} - /btw side chat, hiding`);
    hideSideChatAgent(id);
  }

  if (EXTERNAL_IDLE_HIDE_MS > 0) {
    const idle: number[] = [];
    for (const [id, agent] of store) {
      if (!agent.isExternal || !isMainAgent(agent) || !agent.jsonlFile) continue;
      const stat = statOf(agent.jsonlFile);
      // A missing transcript is the existing stale check's business, not ours.
      if (!stat) continue;
      // lastDataAt is "now" at adoption, so a just-resumed old session is
      // not hidden before its first write; restored agents start at 0.
      const lastActive = Math.max(stat.mtimeMs, agent.lastDataAt || 0);
      if (now - lastActive > EXTERNAL_IDLE_HIDE_MS) idle.push(id);
    }
    for (const id of idle) {
      console.log(
        `[Pixel Agents] Agent ${id} - idle over ${Math.round(EXTERNAL_IDLE_HIDE_MS / 60_000)} min, hiding`,
      );
      retireIdleAgent(id);
    }
  }
  for (const message of agentTitleMessages(store)) store.broadcast(message);
  // Forget titles of transcripts no agent holds any more.
  const live = new Set<string>();
  for (const [, agent] of store) if (agent.jsonlFile) live.add(agent.jsonlFile);
  for (const file of titleCache.keys()) if (!live.has(file)) titleCache.delete(file);
}
