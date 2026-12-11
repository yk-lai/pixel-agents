/** custom: the chat panel's size rules. */

import { describe, expect, it } from 'vitest';

import {
  DEFAULT_PANEL_SHARE,
  dragShare,
  panelPixels,
  parsePanelShare,
} from '../src/components/chatPanelSize.js';
import {
  CHAT_PANEL_EDGE_MARGIN_PX,
  CHAT_PANEL_MIN_HEIGHT_PX,
  CHAT_PANEL_MIN_WIDTH_PX,
} from '../src/constants.js';

const room = { left: 100, top: 50, width: 1000, height: 600 };

describe('chat panel size', () => {
  it('defaults to 80% and ignores a bad saved size', () => {
    expect(DEFAULT_PANEL_SHARE).toEqual({ w: 0.8, h: 0.8 });
    expect(parsePanelShare(null)).toBe(DEFAULT_PANEL_SHARE);
    expect(parsePanelShare('{"w":2,"h":0.5}')).toBe(DEFAULT_PANEL_SHARE);
    expect(parsePanelShare('nope')).toBe(DEFAULT_PANEL_SHARE);
    expect(parsePanelShare('{"w":0.5,"h":0.6}')).toEqual({ w: 0.5, h: 0.6 });
  });

  it('keeps the panel between its minimum and the office', () => {
    expect(panelPixels({ w: 0.01, h: 0.01 }, 1000, 600)).toEqual({
      width: CHAT_PANEL_MIN_WIDTH_PX,
      height: CHAT_PANEL_MIN_HEIGHT_PX,
    });
    expect(panelPixels({ w: 1, h: 1 }, 1000, 600)).toEqual({
      width: 1000 - 2 * CHAT_PANEL_EDGE_MARGIN_PX,
      height: 600 - 2 * CHAT_PANEL_EDGE_MARGIN_PX,
    });
    // An office smaller than the minimum: the panel fits it.
    expect(panelPixels({ w: 0.5, h: 0.5 }, 200, 100).width).toBe(
      200 - 2 * CHAT_PANEL_EDGE_MARGIN_PX,
    );
  });

  it('grows symmetrically around the centre, on the dragged axes only', () => {
    const centreX = room.left + room.width / 2;
    const next = dragShare(
      { w: 0.8, h: 0.8 },
      { x: true, y: false },
      { x: centreX + 300, y: 0 },
      room,
    );
    expect(next).toEqual({ w: 0.6, h: 0.8 });
    const left = dragShare(next, { x: true, y: false }, { x: centreX - 300, y: 0 }, room);
    expect(left.w).toBeCloseTo(0.6);
  });
});
