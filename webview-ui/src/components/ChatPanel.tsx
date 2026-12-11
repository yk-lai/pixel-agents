/**
 * custom: the selected agent's chat, read-only, docked at the bottom of the
 * office. The server streams it (watchAgentChat → agentChat); this only
 * shows it, following the newest line unless the user scrolled up.
 */

import { useEffect, useLayoutEffect, useRef, useState } from 'react';

import type { AgentChatEntry } from '../../../core/src/messages.js';
import { CHAT_PANEL_MAX_ENTRIES } from '../constants.js';
import { onReconnect } from '../transport/onReconnect.js';
import type { MessageTransport } from '../transport/types.js';

interface ChatPanelProps {
  agentId: number;
  title: string;
  transport: MessageTransport;
  onClose: () => void;
}

/** Within this many pixels of the bottom counts as following the chat. */
const FOLLOW_SLOP_PX = 24;

export function ChatPanel({ agentId, title, transport, onClose }: ChatPanelProps) {
  const [entries, setEntries] = useState<AgentChatEntry[] | null>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const following = useRef(true);

  useEffect(() => {
    setEntries(null);
    following.current = true;
    const watch = () => transport.send({ type: 'watchAgentChat', id: agentId });
    const offMessage = transport.onMessage((msg) => {
      if (msg.type !== 'agentChat' || msg.id !== agentId) return;
      setEntries((prev) => {
        const next = msg.reset || !prev ? msg.entries : [...prev, ...msg.entries];
        return next.length > CHAT_PANEL_MAX_ENTRIES ? next.slice(-CHAT_PANEL_MAX_ENTRIES) : next;
      });
    });
    // A reconnect is a new connection on the server: watch again.
    const offReconnect = onReconnect(transport, watch);
    watch();
    return () => {
      offMessage();
      offReconnect();
      transport.send({ type: 'watchAgentChat' });
    };
  }, [agentId, transport]);

  useLayoutEffect(() => {
    const body = bodyRef.current;
    if (body && following.current) body.scrollTop = body.scrollHeight;
  }, [entries]);

  return (
    <div
      data-testid="chat-panel"
      className="absolute left-1/2 -translate-x-1/2 bottom-72 z-20 pixel-panel p-0 flex flex-col pointer-events-auto"
      style={{ width: 'min(720px, calc(100% - 40px))', height: 'min(320px, 40%)' }}
      onMouseDown={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
    >
      <div className="flex items-center justify-between py-4 px-8 border-b border-border shrink-0">
        <span className="text-base text-accent truncate">{title}</span>
        <span className="flex items-center gap-8 shrink-0">
          <span className="text-sm text-text-muted">read only</span>
          <button
            onClick={onClose}
            aria-label="Close chat"
            className="bg-transparent border-none text-text-muted cursor-pointer text-sm px-2 leading-none"
          >
            x
          </button>
        </span>
      </div>
      <div
        ref={bodyRef}
        className="flex-1 overflow-y-auto py-6 px-8 flex flex-col gap-6 select-text"
        onScroll={(e) => {
          const b = e.currentTarget;
          following.current = b.scrollHeight - b.scrollTop - b.clientHeight < FOLLOW_SLOP_PX;
        }}
      >
        {entries === null && <span className="text-sm text-text-muted">Loading…</span>}
        {entries?.length === 0 && <span className="text-sm text-text-muted">No messages yet.</span>}
        {entries?.map((entry, i) => (
          <ChatLine key={i} entry={entry} />
        ))}
      </div>
    </div>
  );
}

function ChatLine({ entry }: { entry: AgentChatEntry }) {
  if (entry.kind === 'tool') {
    return <div className="text-sm text-text-muted truncate">· {entry.text}</div>;
  }
  return (
    <div
      className={`text-base whitespace-pre-wrap break-words ${
        entry.kind === 'user' ? 'text-accent' : 'text-text'
      }`}
    >
      {entry.kind === 'user' ? '> ' : ''}
      {entry.text}
    </div>
  );
}
