/**
 * custom: the selected agent's chat, read-only, centred over the office
 * (80% of it until the user drags an edge or corner; the size is kept per
 * browser, and a double-click on the header puts it back). The server
 * streams it (watchAgentChat → agentChat); this only shows it, following the
 * newest line unless the user scrolled up.
 */

import type { PointerEvent as ReactPointerEvent } from 'react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';

import type { AgentChatEntry } from '../../../core/src/messages.js';
import {
  CHAT_PANEL_EDGE_MARGIN_PX,
  CHAT_PANEL_FOLLOW_SLOP_PX,
  CHAT_PANEL_HANDLE_PX,
  CHAT_PANEL_MAX_ENTRIES,
  CHAT_PANEL_MIN_HEIGHT_PX,
  CHAT_PANEL_MIN_WIDTH_PX,
  CHAT_PANEL_SIZE_KEY,
} from '../constants.js';
import { onReconnect } from '../transport/onReconnect.js';
import type { MessageTransport } from '../transport/types.js';
import { chatRows } from './chatGroups.js';
import { ChatMarkdown } from './ChatMarkdown.js';
import type { PanelShare } from './chatPanelSize.js';
import { DEFAULT_PANEL_SHARE, dragShare, parsePanelShare } from './chatPanelSize.js';
import { formatSentAt } from './chatSentAt.js';
import { PixelIcon } from './ui/PixelIcon.js';

/** The edges and corners that resize the panel, and the axes each moves. */
const HANDLES = [
  { key: 'n', x: false, y: true, cursor: 'ns-resize', style: { top: 0, left: 0, right: 0 } },
  { key: 's', x: false, y: true, cursor: 'ns-resize', style: { bottom: 0, left: 0, right: 0 } },
  { key: 'w', x: true, y: false, cursor: 'ew-resize', style: { left: 0, top: 0, bottom: 0 } },
  { key: 'e', x: true, y: false, cursor: 'ew-resize', style: { right: 0, top: 0, bottom: 0 } },
  { key: 'nw', x: true, y: true, cursor: 'nwse-resize', style: { top: 0, left: 0 } },
  { key: 'ne', x: true, y: true, cursor: 'nesw-resize', style: { top: 0, right: 0 } },
  { key: 'sw', x: true, y: true, cursor: 'nesw-resize', style: { bottom: 0, left: 0 } },
  { key: 'se', x: true, y: true, cursor: 'nwse-resize', style: { bottom: 0, right: 0 } },
] as const;

function savedShare(): PanelShare {
  try {
    return parsePanelShare(localStorage.getItem(CHAT_PANEL_SIZE_KEY));
  } catch {
    return DEFAULT_PANEL_SHARE;
  }
}

function saveShare(share: PanelShare | null): void {
  try {
    if (share) localStorage.setItem(CHAT_PANEL_SIZE_KEY, JSON.stringify(share));
    else localStorage.removeItem(CHAT_PANEL_SIZE_KEY);
  } catch {
    // storage unavailable: the size lasts until reload
  }
}

/** A CSS length: this share of the office, at least `min`, inside its margins. */
function sizeCss(share: number, min: number): string {
  const room = `calc(100% - ${2 * CHAT_PANEL_EDGE_MARGIN_PX}px)`;
  return `clamp(min(${min}px, ${room}), ${share * 100}%, ${room})`;
}

interface ChatPanelProps {
  agentId: number;
  title: string;
  transport: MessageTransport;
  onClose: () => void;
}

export function ChatPanel({ agentId, title, transport, onClose }: ChatPanelProps) {
  const [entries, setEntries] = useState<AgentChatEntry[] | null>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const panelRef = useRef<HTMLDivElement>(null);
  const [share, setShare] = useState<PanelShare>(savedShare);

  const startResize = (axes: { x: boolean; y: boolean }) => (e: ReactPointerEvent) => {
    const room = (panelRef.current?.offsetParent as HTMLElement | null)?.getBoundingClientRect();
    if (!room || room.width <= 0 || room.height <= 0) return;
    e.preventDefault();
    e.stopPropagation();
    const target = e.currentTarget as HTMLElement;
    target.setPointerCapture(e.pointerId);
    let latest = share;
    const move = (ev: PointerEvent) => {
      latest = dragShare(latest, axes, { x: ev.clientX, y: ev.clientY }, room);
      setShare(latest);
    };
    const end = () => {
      target.removeEventListener('pointermove', move);
      target.removeEventListener('pointerup', end);
      target.removeEventListener('pointercancel', end);
      saveShare(latest);
    };
    target.addEventListener('pointermove', move);
    target.addEventListener('pointerup', end);
    target.addEventListener('pointercancel', end);
  };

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
      ref={panelRef}
      className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 z-20 pixel-panel p-0 flex flex-col pointer-events-auto"
      style={{
        width: sizeCss(share.w, CHAT_PANEL_MIN_WIDTH_PX),
        height: sizeCss(share.h, CHAT_PANEL_MIN_HEIGHT_PX),
      }}
      onMouseDown={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
    >
      {HANDLES.map((h) => (
        <div
          key={h.key}
          aria-hidden
          className="absolute z-10"
          style={{
            ...h.style,
            cursor: h.cursor,
            width: h.x && !h.y ? CHAT_PANEL_HANDLE_PX : h.x ? 2 * CHAT_PANEL_HANDLE_PX : undefined,
            height: h.y && !h.x ? CHAT_PANEL_HANDLE_PX : h.y ? 2 * CHAT_PANEL_HANDLE_PX : undefined,
            touchAction: 'none',
          }}
          onPointerDown={startResize(h)}
        />
      ))}
      <div
        className="flex items-center justify-between py-4 px-8 border-b border-border shrink-0 select-none"
        title="Drag an edge or corner to resize; double-click to reset"
        onDoubleClick={() => {
          setShare(DEFAULT_PANEL_SHARE);
          saveShare(null);
        }}
      >
        <span className="text-base text-accent truncate">{title}</span>
        <span className="flex items-center gap-8 shrink-0">
          <span className="text-sm text-text-muted">read only</span>
          <button
            onClick={onClose}
            aria-label="Close chat"
            className="bg-transparent border-none text-text-muted cursor-pointer px-2 leading-none flex items-center"
          >
            <PixelIcon name="close" scale={1} />
          </button>
        </span>
      </div>
      <div
        ref={bodyRef}
        className="chat-panel-text flex-1 overflow-y-auto py-8 px-12 flex flex-col gap-8 select-text"
        onScroll={(e) => {
          const b = e.currentTarget;
          following.current =
            b.scrollHeight - b.scrollTop - b.clientHeight < CHAT_PANEL_FOLLOW_SLOP_PX;
        }}
      >
        {entries === null && <span className="text-sm text-text-muted">Loading…</span>}
        {entries?.length === 0 && <span className="text-sm text-text-muted">No messages yet.</span>}
        {entries &&
          chatRows(entries).map((row) =>
            row.kind === 'tools' ? (
              <div key={row.key} className="chat-panel-tools">
                {row.entries.map((entry, j) => (
                  <ChatLine key={j} entry={entry} />
                ))}
              </div>
            ) : (
              <ChatLine key={row.key} entry={row.entry} />
            ),
          )}
      </div>
    </div>
  );
}

function SentAt({ at }: { at?: string }) {
  const label = formatSentAt(at);
  return label ? <div className="chat-panel-sent text-text-muted">sent at {label}</div> : null;
}

function ChatLine({ entry }: { entry: AgentChatEntry }) {
  if (entry.kind === 'tool') {
    // A tool line stays one line: its time shows on hover.
    const label = formatSentAt(entry.at);
    return (
      <div
        className="chat-panel-tool text-text-muted truncate"
        title={label ? `sent at ${label}` : undefined}
      >
        · {entry.text}
      </div>
    );
  }
  if (entry.kind === 'assistant') {
    return (
      <div className="text-text break-words">
        <ChatMarkdown text={entry.text} />
        <SentAt at={entry.at} />
      </div>
    );
  }
  // What the user typed, shown as typed.
  return (
    <div className="break-words">
      <div className="text-accent whitespace-pre-wrap">&gt; {entry.text}</div>
      <SentAt at={entry.at} />
    </div>
  );
}
