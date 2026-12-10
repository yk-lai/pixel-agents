/**
 * Three local tweaks to the office, run on one timer:
 *
 * 1. Titles: each agent is labelled with its conversation's title (the
 *    provider's `conversationTitle`: /rename, else the generated title, else
 *    the last prompt) instead of its Directory name. Sent as `agentTitle`
 *    every tick and on connect (agentTitleMessages), privileged clients only
 *    (a title can be the user's own prompt text), so a client that joined
 *    late, or a character created after a tick, gets it without a change. An
 *    untitled agent (a fresh /clear) is sent an empty title.
 *
 * 2. Idle hiding: an adopted (external) agent whose transcript has had no new
 *    data for EXTERNAL_IDLE_HIDE_MS leaves the office. It leaves the way a
 *    SessionEnd takes it (teammates, background spawns, session route), but
 *    without the dismissal cooldown, and its transcript is forgotten, so the
 *    external scan or its next hook event adopts it again as soon as it acts.
 *    Agents launched from the office (with a terminal) are never hidden, nor
 *    is one still waiting on the user (an approval, or a tool still open,
 *    such as a question it asked).
 *
 * 3. Hidden sessions (for Claude, desktop /btw side chats; the provider's
 *    `isHiddenSession`): adoptExternalSession refuses one, and one adopted
 *    before it was marked is hidden on the next tick for good (permanently
 *    dismissed, kept known, so no scan or hook brings it back).
 */

import * as fs from 'fs';

import type { AgentTitle } from '../../core/src/messages.js';
import type { AgentStateStore } from './agentStateStore.js';
import { EXTERNAL_IDLE_HIDE_MS } from './constants.js';
import { claudeProvider, hookProviderById } from './providers/index.js';
import type { AgentState } from './types.js';

/** How an agent taken out of the office leaves: `forget` (re-adopted when it
 *  acts again) or `dismiss` (never adopted again). */
export type RetireFate = 'forget' | 'dismiss';

interface TranscriptFacts {
  providerId: string | undefined;
  size: number;
  mtimeMs: number;
  title: string | undefined;
  hidden: boolean;
}

/** Title and hidden-ness per transcript, re-read only when the file's size or
 *  mtime moves (or another provider asks). */
const factsCache = new Map<string, TranscriptFacts>();

function statOf(file: string): fs.Stats | null {
  try {
    return fs.statSync(file);
  } catch {
    return null;
  }
}

/** A transcript's title and whether its provider hides it, or null when it can't be read. */
function factsOf(file: string, providerId?: string): TranscriptFacts | null {
  const stat = file ? statOf(file) : null;
  if (!stat) return null;
  const cached = factsCache.get(file);
  if (
    cached &&
    cached.providerId === providerId &&
    cached.size === stat.size &&
    cached.mtimeMs === stat.mtimeMs
  ) {
    return cached;
  }
  const provider = hookProviderById(providerId) ?? claudeProvider;
  const facts: TranscriptFacts = {
    providerId,
    size: stat.size,
    mtimeMs: stat.mtimeMs,
    title: provider.conversationTitle?.(file),
    hidden: provider.isHiddenSession?.(file) ?? false,
  };
  factsCache.set(file, facts);
  return facts;
}

/** Whether a transcript is a session the office never shows (see 3 above). */
export function isHiddenTranscript(file: string, providerId?: string): boolean {
  return factsOf(file, providerId)?.hidden ?? false;
}

/** Main agents only: teammates carry their own name label and leave with their lead. */
function isMainAgent(agent: AgentState): boolean {
  return agent.leadAgentId === undefined;
}

/** One `agentTitle` message per main agent; an empty title when it has none. */
export function agentTitleMessages(store: AgentStateStore) {
  const messages = [];
  for (const [id, agent] of store) {
    if (!isMainAgent(agent)) continue;
    const title = factsOf(agent.jsonlFile, agent.providerId)?.title ?? '';
    messages.push({ type: 'agentTitle' as const, id, title } satisfies AgentTitle);
  }
  return messages;
}

/** Whether an agent is waiting on the user: an approval asked, or a tool still
 *  open (a question it asked stays open until answered). */
function isWaitingOnUser(agent: AgentState): boolean {
  return agent.permissionSent || agent.activeToolNames.size > 0;
}

/** Take hidden sessions and long-idle adopted agents out of the office. */
export function retireHiddenAndIdle(
  store: AgentStateStore,
  retire: (id: number, fate: RetireFate) => void,
  now: number = Date.now(),
): void {
  const leaving: Array<{ id: number; fate: RetireFate; why: string }> = [];
  for (const [id, agent] of store) {
    if (!agent.isExternal || !isMainAgent(agent) || !agent.jsonlFile) continue;
    // A missing transcript is the existing stale check's business, not ours.
    const facts = factsOf(agent.jsonlFile, agent.providerId);
    if (!facts) continue;
    // One adopted before its provider could tell it is hidden.
    if (facts.hidden) {
      leaving.push({ id, fate: 'dismiss', why: 'hidden session' });
      continue;
    }
    if (EXTERNAL_IDLE_HIDE_MS <= 0 || isWaitingOnUser(agent)) continue;
    // lastDataAt is "now" at adoption, so a just-resumed old session is
    // not hidden before its first write; restored agents start at 0.
    const lastActive = Math.max(facts.mtimeMs, agent.lastDataAt || 0);
    if (now - lastActive > EXTERNAL_IDLE_HIDE_MS) {
      leaving.push({
        id,
        fate: 'forget',
        why: `idle over ${Math.round(EXTERNAL_IDLE_HIDE_MS / 60_000)} min`,
      });
    }
  }
  for (const { id, fate, why } of leaving) {
    console.log(`[Pixel Agents] Agent ${id} - ${why}, hiding`);
    retire(id, fate);
  }
}

/** One tick: hide hidden sessions and idle external agents, then broadcast
 *  the titles of those left. */
export function checkTitlesAndIdle(
  store: AgentStateStore,
  retire: (id: number, fate: RetireFate) => void,
  now: number = Date.now(),
): void {
  retireHiddenAndIdle(store, retire, now);
  for (const message of agentTitleMessages(store)) store.broadcast(message);
  // Forget transcripts no agent holds any more.
  const live = new Set<string>();
  for (const [, agent] of store) if (agent.jsonlFile) live.add(agent.jsonlFile);
  for (const file of factsCache.keys()) if (!live.has(file)) factsCache.delete(file);
}
