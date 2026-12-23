/** custom: tells the office which commands each agent left running in the background. */

import type { AgentBackground } from '../../core/src/messages.js';
import type { AgentStateStore } from './agentStateStore.js';
import { claudeProvider, hookProviderById } from './providers/index.js';

/** Re-read every agent's background commands and broadcast those that changed.
 *  A teammate has none of its own: an agent that becomes one loses its list. */
export function checkBackgroundCommands(store: AgentStateStore): void {
  for (const [id, agent] of store) {
    const provider = hookProviderById(agent.providerId) ?? claudeProvider;
    const isMain = agent.leadAgentId === undefined && agent.jsonlFile;
    const commands = (isMain && provider.backgroundCommands?.(agent.jsonlFile)) || [];
    if (JSON.stringify(commands) === JSON.stringify(agent.backgroundCommands)) continue;
    agent.backgroundCommands = commands;
    store.broadcast({ type: 'agentBackground', id, commands } satisfies AgentBackground);
  }
}
