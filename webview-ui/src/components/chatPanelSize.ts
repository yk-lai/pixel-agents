/**
 * custom: the chat panel's size (pure). Kept as shares of the office's width
 * and height, so a window resize keeps the proportion; clamped to a readable
 * minimum and to the office, less a margin.
 */

import {
  CHAT_PANEL_DEFAULT_SHARE,
  CHAT_PANEL_EDGE_MARGIN_PX,
  CHAT_PANEL_MIN_HEIGHT_PX,
  CHAT_PANEL_MIN_WIDTH_PX,
} from '../constants.js';

export interface PanelShare {
  w: number;
  h: number;
}

export const DEFAULT_PANEL_SHARE: PanelShare = {
  w: CHAT_PANEL_DEFAULT_SHARE,
  h: CHAT_PANEL_DEFAULT_SHARE,
};

/** A saved size, or the default when it is missing or not a sane share. */
export function parsePanelShare(raw: string | null): PanelShare {
  try {
    const v = JSON.parse(raw ?? '') as Partial<PanelShare>;
    const ok = (n: unknown): n is number => typeof n === 'number' && n > 0 && n <= 1;
    if (ok(v.w) && ok(v.h)) return { w: v.w, h: v.h };
  } catch {
    // fall through
  }
  return DEFAULT_PANEL_SHARE;
}

function clamp(px: number, min: number, room: number): number {
  const max = Math.max(room - 2 * CHAT_PANEL_EDGE_MARGIN_PX, 0);
  return Math.min(Math.max(px, Math.min(min, max)), max);
}

/** The panel's pixel size in an office of this size. */
export function panelPixels(share: PanelShare, roomW: number, roomH: number) {
  return {
    width: clamp(share.w * roomW, CHAT_PANEL_MIN_WIDTH_PX, roomW),
    height: clamp(share.h * roomH, CHAT_PANEL_MIN_HEIGHT_PX, roomH),
  };
}

/**
 * The share a drag asks for. The panel stays centred, so it is twice the
 * pointer's distance from the centre on each axis the handle moves.
 */
export function dragShare(
  prev: PanelShare,
  axes: { x: boolean; y: boolean },
  pointer: { x: number; y: number },
  room: { left: number; top: number; width: number; height: number },
): PanelShare {
  const px = panelPixels(
    {
      w: axes.x ? (2 * Math.abs(pointer.x - (room.left + room.width / 2))) / room.width : prev.w,
      h: axes.y ? (2 * Math.abs(pointer.y - (room.top + room.height / 2))) / room.height : prev.h,
    },
    room.width,
    room.height,
  );
  return { w: px.width / room.width, h: px.height / room.height };
}
