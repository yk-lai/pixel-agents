/**
 * custom: Delete on a selected agent sends it away until its session acts
 * again (server: AgentRuntime.despawnIdleAgent). Only an idle agent goes: not
 * one working, waiting on an approval, with a tool still open, with a helper
 * at work, or mid spawn/despawn effect. The server checks again.
 */

import type { Character, ToolActivity } from './types.js';

export function canDespawn(ch: Character | undefined, tools: ToolActivity[] | undefined): boolean {
  if (!ch || ch.isSubagent || ch.matrixEffect) return false;
  if (ch.isActive || ch.helpersWorking || ch.bubbleType === 'permission') return false;
  return !(tools ?? []).some((t) => !t.done);
}

/** Whether a key press is the Delete gesture: Delete, or Backspace (a Mac's delete key). */
export function isDespawnKey(e: {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
}): boolean {
  if (e.metaKey || e.ctrlKey || e.altKey) return false;
  return e.key === 'Delete' || e.key === 'Backspace';
}
