/**
 * Idle agents rest in the lounge (the Area labelled "Lounge"): when a turn
 * ends they walk there and sit on a free lounge seat, and when work comes
 * they walk back to their desk. Without a lounge they rest at their desk.
 *
 * Run with: npm test
 */

import assert from 'node:assert/strict';

import { beforeAll, test } from 'vitest';

import { AREA_DEFAULT_COLORS } from '../src/constants.js';
import { restoreAgents } from '../src/office/engine/existingAgents.js';
import { OfficeState } from '../src/office/engine/officeState.js';
import type { LoadedAssetData } from '../src/office/layout/furnitureCatalog.js';
import { buildDynamicCatalog } from '../src/office/layout/furnitureCatalog.js';
import type { OfficeLayout } from '../src/office/types.js';
import { CharacterState, TileType } from '../src/office/types.js';

beforeAll(() => {
  const chair: LoadedAssetData['catalog'][number] = {
    id: 'TEST_CHAIR',
    label: 'chair',
    category: 'chairs',
    width: 16,
    height: 16,
    footprintW: 1,
    footprintH: 1,
    isDesk: false,
  };
  assert.ok(buildDynamicCatalog({ catalog: [chair], sprites: { TEST_CHAIR: [['c']] } }));
});

const COLS = 10;
const ROWS = 6;
const LOUNGE_FROM_COL = 6;

/** Desk chairs `a` and `d` on the left; the right-hand columns are the lounge, with chairs `b` and `c`. */
function office(loungeLabel: string | null, loungeChairs = ['b', 'c']): OfficeLayout {
  const spots: Record<string, [number, number]> = { b: [8, 2], c: [8, 4] };
  return {
    version: 1,
    cols: COLS,
    rows: ROWS,
    tiles: new Array<TileType>(COLS * ROWS).fill(TileType.FLOOR_1),
    furniture: [
      { uid: 'a', type: 'TEST_CHAIR', col: 1, row: 1 },
      { uid: 'd', type: 'TEST_CHAIR', col: 1, row: 4 },
      ...loungeChairs.map((uid) => ({
        uid,
        type: 'TEST_CHAIR',
        col: spots[uid][0],
        row: spots[uid][1],
      })),
    ],
    ...(loungeLabel
      ? {
          areas: [{ label: loungeLabel, color: AREA_DEFAULT_COLORS[0] }],
          areaTiles: Array.from({ length: COLS * ROWS }, (_, i) =>
            i % COLS >= LOUNGE_FROM_COL ? loungeLabel : null,
          ),
        }
      : {}),
  };
}

function run(os: OfficeState, seconds: number): void {
  for (let t = 0; t < seconds; t += 1 / 30) os.update(1 / 30);
}

function seatedAgent(layout: OfficeLayout): OfficeState {
  const os = new OfficeState(layout);
  os.addAgent(1, undefined, undefined, 'a', true);
  os.setAgentActive(1, true);
  run(os, 1);
  return os;
}

test('a turn that ends sends the agent to a lounge seat, and work brings it back', () => {
  const os = seatedAgent(office('Lounge'));
  const ch = os.characters.get(1)!;
  assert.equal(ch.seatId, 'a');
  assert.equal(ch.state, CharacterState.TYPE);

  os.setAgentActive(1, false);
  run(os, 10);
  assert.ok(ch.loungeSeatId === 'b' || ch.loungeSeatId === 'c', 'holds a lounge seat');
  assert.ok(ch.tileCol >= LOUNGE_FROM_COL, 'is in the lounge');
  assert.equal(ch.state, CharacterState.TYPE, 'sitting');
  const seat = os.seats.get(ch.loungeSeatId!)!;
  assert.deepEqual([ch.tileCol, ch.tileRow], [seat.seatCol, seat.seatRow]);

  os.setAgentActive(1, true);
  run(os, 10);
  assert.equal(ch.loungeSeatId, null, 'let the lounge seat go');
  assert.deepEqual([ch.tileCol, ch.tileRow], [1, 1], 'back at its desk');
  assert.equal(ch.state, CharacterState.TYPE);
});

test('two resting agents never share a lounge seat', () => {
  const os = new OfficeState(office('lounge', ['b']));
  os.addAgent(1, undefined, undefined, 'a', true);
  os.addAgent(2, undefined, undefined, 'd', true);
  os.setAgentActive(1, true);
  os.setAgentActive(2, true);
  run(os, 1);
  os.setAgentActive(1, false);
  os.setAgentActive(2, false);
  run(os, 10);
  const held = [...os.characters.values()].map((c) => c.loungeSeatId);
  assert.equal(held.filter((uid) => uid === 'b').length, 1, 'one of them sits on b');
  for (const c of os.characters.values()) {
    assert.ok(c.tileCol >= LOUNGE_FROM_COL, `agent ${c.id} is in the lounge`);
  }
});

test('without a lounge an idle agent never holds a lounge seat', () => {
  const os = seatedAgent(office(null));
  const ch = os.characters.get(1)!;
  os.setAgentActive(1, false);
  run(os, 30);
  assert.ok(!ch.loungeSeatId);
});

test('a lead whose helper is still working stays seated at its desk, then rests', () => {
  const os = seatedAgent(office('Lounge'));
  const ch = os.characters.get(1)!;
  os.addSubagent(1, 'toolu_bg');
  os.setAgentActive(1, false);
  run(os, 10);
  assert.ok(!ch.loungeSeatId, 'no lounge seat');
  assert.deepEqual([ch.tileCol, ch.tileRow], [1, 1], 'still at its desk');
  assert.equal(ch.state, CharacterState.TYPE, 'seated');

  os.removeSubagent(1, 'toolu_bg');
  run(os, 15);
  assert.ok(ch.tileCol >= LOUNGE_FROM_COL, 'went to the lounge once the helper left');
});

test('a lead resting in the lounge goes back to its desk when a helper starts', () => {
  const os = seatedAgent(office('Lounge'));
  const ch = os.characters.get(1)!;
  os.setAgentActive(1, false);
  run(os, 10);
  assert.ok(ch.loungeSeatId, 'resting in the lounge');
  os.addSubagent(1, 'toolu_bg');
  run(os, 10);
  assert.equal(ch.loungeSeatId, null);
  assert.deepEqual([ch.tileCol, ch.tileRow], [1, 1], 'back at its desk');
});

test('an idle agent restored at its desk goes straight to the lounge', () => {
  const os = new OfficeState(office('Lounge'));
  os.addAgent(1, undefined, undefined, 'a', true);
  os.restAgent(1);
  const ch = os.characters.get(1)!;
  run(os, 10);
  assert.ok(ch.tileCol >= LOUNGE_FROM_COL, 'in the lounge, not resting at its desk');
});

test('a lounge chair an agent rests on is not given to anyone else', () => {
  // One lounge chair, b: agent 1 rests on it.
  const os = new OfficeState(office('Lounge', ['b']));
  os.addAgent(1, undefined, undefined, 'a', true);
  os.setAgentActive(1, true);
  run(os, 1);
  os.setAgentActive(1, false);
  run(os, 10);
  const resting = os.characters.get(1)!;
  assert.equal(resting.loungeSeatId, 'b');

  // A new agent asking for b (a resumed conversation's old seat) gets another seat.
  os.addAgent(2, undefined, undefined, 'b', true);
  assert.notEqual(os.characters.get(2)!.seatId, 'b');
  // A teammate seated beside agent 1 never gets b either, nor the last agent
  // when b is the only seat left.
  os.addAgent(3, undefined, undefined, undefined, true, undefined, 1);
  assert.notEqual(os.characters.get(3)!.seatId, 'b');
  os.addAgent(4, undefined, undefined, undefined, true);
  assert.notEqual(os.characters.get(4)!.seatId, 'b');
  // Nor can an agent be moved onto it.
  os.reassignSeat(2, 'b');
  assert.notEqual(os.characters.get(2)!.seatId, 'b');
  assert.equal(os.seats.get('b')!.assigned, false);
});

test('an unreachable lounge: idle agents wander the office and hold no lounge chair', () => {
  // A wall column cuts the lounge off from the desks.
  const layout = office('Lounge', ['b']);
  for (let row = 0; row < ROWS; row++)
    layout.tiles[row * COLS + LOUNGE_FROM_COL - 1] = TileType.WALL;
  const os = new OfficeState(layout);
  os.addAgent(1, undefined, undefined, 'a', true);
  os.setAgentActive(1, true);
  run(os, 1);
  const ch = os.characters.get(1)!;
  os.setAgentActive(1, false);
  let walking = 0;
  const frames = 60 * 30;
  for (let i = 0; i < frames; i++) {
    os.update(1 / 30);
    if (ch.state === CharacterState.WALK) walking++;
  }
  assert.ok(ch.tileCol < LOUNGE_FROM_COL - 1, 'still on the office side');
  assert.ok(!ch.loungeSeatId, 'holds no lounge chair it cannot reach');
  assert.ok(walking < frames * 0.8, 'pauses between walks instead of walking nonstop');
  assert.ok(os.isSeatFree('b'), 'the lounge chair is still free');
});

test('an agent sent from its lounge chair to its desk lets the chair go', () => {
  const os = seatedAgent(office('Lounge', ['b']));
  const ch = os.characters.get(1)!;
  os.setAgentActive(1, false);
  run(os, 10);
  assert.equal(ch.loungeSeatId, 'b', 'resting on b');
  os.sendToSeat(1);
  run(os, 10);
  assert.deepEqual([ch.tileCol, ch.tileRow], [1, 1], 'at its desk');
  assert.equal(ch.loungeSeatId, null, 'b is no longer held');
  assert.equal(os.isSeatFree('b'), true);
});

test('a lounge seat is never a desk while another seat is free', () => {
  const os = new OfficeState(office('Lounge'));
  // A saved lounge seat (an older pick) is passed over for a desk.
  os.addAgent(1, undefined, undefined, 'b', true);
  // Random picks never land in the lounge while desks are free.
  os.addAgent(2, undefined, undefined, undefined, true);
  const seats = [1, 2].map((id) => os.characters.get(id)!.seatId);
  assert.deepEqual(seats.sort(), ['a', 'd']);
  // Only once every desk is taken does a lounge seat serve.
  os.addAgent(3, undefined, undefined, undefined, true);
  assert.ok(['b', 'c'].includes(os.characters.get(3)!.seatId!));
});

test('a layout reload moves an agent off a lounge seat it held as its desk', () => {
  const os = new OfficeState(office(null));
  os.addAgent(1, undefined, undefined, 'b', true);
  assert.equal(os.characters.get(1)!.seatId, 'b');
  os.rebuildFromLayout(office('Lounge'));
  assert.ok(['a', 'd'].includes(os.characters.get(1)!.seatId!));
});

test('with every desk taken, a saved lounge seat and a layout reload keep their sofa', () => {
  const os = new OfficeState(office('Lounge'));
  os.addAgent(1, undefined, undefined, 'a', true);
  os.addAgent(2, undefined, undefined, 'd', true);
  // Only sofas are free: the saved one is honoured, not a random one.
  os.addAgent(3, undefined, undefined, 'c', true);
  assert.equal(os.characters.get(3)!.seatId, 'c');
  for (let i = 0; i < 10; i++) {
    os.rebuildFromLayout(office('Lounge'));
    assert.equal(os.characters.get(3)!.seatId, 'c', 'not shuffled to another sofa');
  }
});

test('a snapshot never trades a desk for a lounge seat, but seats a seatless agent there when the office is full', () => {
  const os = new OfficeState(office('Lounge'));
  os.addAgent(1, undefined, undefined, 'a', true);
  os.syncAgent(1, undefined, undefined, 'b');
  assert.equal(os.characters.get(1)!.seatId, 'a', 'stays at its desk while d is free');
  os.addAgent(2, undefined, undefined, 'd', true);
  os.syncAgent(1, undefined, undefined, 'b');
  assert.equal(os.characters.get(1)!.seatId, 'a', 'still keeps its desk with the office full');
  // Three agents, two desks: a seatless one takes the server's sofa.
  os.addAgent(3, undefined, undefined, 'c', true);
  os.seats.get('c')!.assigned = false;
  os.characters.get(3)!.seatId = null;
  os.syncAgent(3, undefined, undefined, 'b');
  assert.equal(os.characters.get(3)!.seatId, 'b');
});

test('a Directory mapped to the lounge still gets a lounge seat', () => {
  const os = new OfficeState(office('Lounge'));
  os.setAreaMappings({ chill: ['Lounge'] });
  os.addAgent(1, undefined, undefined, undefined, true, 'chill');
  assert.ok(['b', 'c'].includes(os.characters.get(1)!.seatId!));
});

test('a reload that moves a walking agent off its sofa cancels the walk', () => {
  const os = new OfficeState(office(null));
  os.addAgent(1, undefined, undefined, 'b', true);
  const ch = os.characters.get(1)!;
  ch.state = CharacterState.WALK;
  ch.path = [{ col: 5, row: 5 }];
  os.rebuildFromLayout(office('Lounge'));
  assert.ok(['a', 'd'].includes(ch.seatId!));
  assert.deepEqual(ch.path, []);
  assert.notEqual(ch.state, CharacterState.WALK);
});

test('a Directory mapped to the lounge keeps its sofa through reloads', () => {
  const os = new OfficeState(office('Lounge'));
  os.setAreaMappings({ chill: ['Lounge'] });
  os.addAgent(1, undefined, undefined, 'c', true, 'chill');
  assert.equal(os.characters.get(1)!.seatId, 'c', 'the saved sofa is honoured');
  for (let i = 0; i < 10; i++) {
    os.rebuildFromLayout(office('Lounge'));
    assert.equal(os.characters.get(1)!.seatId, 'c', 'not shuffled to another sofa');
  }
});

test('a reload gives a sofa back to the agent that held it before any seatless agent', () => {
  // One sofa, two desks, four agents: one is left without a seat.
  const os = new OfficeState(office('Lounge', ['b']));
  os.addAgent(1, undefined, undefined, 'a', true);
  os.addAgent(2, undefined, undefined, 'd', true);
  os.addAgent(3, undefined, undefined, undefined, true);
  os.addAgent(4, undefined, undefined, undefined, true);
  // Make the later agent (4) the sofa's holder and the earlier one (3) seatless.
  os.characters.get(3)!.seatId = null;
  os.characters.get(4)!.seatId = 'b';
  os.rebuildFromLayout(office('Lounge', ['b']));
  assert.equal(os.characters.get(4)!.seatId, 'b');
  assert.equal(os.characters.get(3)!.seatId, null);
});

test('page-load restore gives saved desks first, so a sofa saver never bumps a desk holder', () => {
  const os = new OfficeState(office('Lounge'));
  // Snapshot order puts the sofa saver first.
  restoreAgents(os, [
    { id: 1, seatId: 'b' },
    { id: 2, seatId: 'a' },
    { id: 3, seatId: 'd' },
  ]);
  assert.equal(os.characters.get(2)!.seatId, 'a');
  assert.equal(os.characters.get(3)!.seatId, 'd');
  assert.equal(os.characters.get(1)!.seatId, 'b', 'every desk taken: it keeps its sofa');
});

/** Two desks (a, d) held by agents 1 and 2, and agent 3 with sofa `c` as its desk. */
function fullOffice(): OfficeState {
  const os = new OfficeState(office('Lounge'));
  os.addAgent(1, undefined, undefined, 'a', true);
  os.addAgent(2, undefined, undefined, 'd', true);
  os.addAgent(3, undefined, undefined, 'c', true);
  assert.equal(os.characters.get(3)!.seatId, 'c');
  return os;
}

/** Every agent has its own seat, and exactly those seats are marked taken. */
function assertSeatsConsistent(os: OfficeState): void {
  const agents = [...os.characters.values()].filter((c) => !c.isSubagent);
  const held = agents.map((c) => c.seatId!).sort();
  assert.equal(new Set(held).size, held.length, 'no shared seat');
  const assigned = [...os.seats].filter(([, seat]) => seat.assigned).map(([uid]) => uid);
  assert.deepEqual(assigned.sort(), held);
}

test('work on a sofa in a full office swaps it for a resting agent’s desk', () => {
  const os = fullOffice();
  for (const id of [1, 2, 3]) os.restAgent(id);
  run(os, 10);
  os.setAgentActive(3, true);
  run(os, 10);
  const worker = os.characters.get(3)!;
  assert.equal(worker.seatId, 'a');
  assert.deepEqual([worker.tileCol, worker.tileRow], [1, 1], 'working at the desk');
  assert.equal(worker.state, CharacterState.TYPE);
  assert.equal(os.characters.get(1)!.seatId, 'c', 'the resting agent takes the sofa over');
  assert.ok(os.characters.get(1)!.tileCol >= LOUNGE_FROM_COL, 'and stays in the lounge');
  assertSeatsConsistent(os);

  // The displaced agent gets a desk the same way when its own work comes.
  os.setAgentActive(1, true);
  run(os, 10);
  assert.equal(os.characters.get(1)!.seatId, 'd');
  assertSeatsConsistent(os);
});

test('with every desk holder working, a sofa worker stays until one of them stops', () => {
  const os = fullOffice();
  run(os, 5);
  assert.equal(os.characters.get(3)!.seatId, 'c');
  // A lead whose helper still works counts as working: its desk is not taken.
  os.addSubagent(2, 'toolu_bg');
  os.setAgentActive(2, false);
  run(os, 5);
  assert.equal(os.characters.get(2)!.seatId, 'd');
  assert.equal(os.characters.get(3)!.seatId, 'c');

  os.setAgentActive(1, false);
  run(os, 10);
  const worker = os.characters.get(3)!;
  assert.equal(worker.seatId, 'a');
  assert.deepEqual([worker.tileCol, worker.tileRow], [1, 1]);
  assert.ok(os.characters.get(1)!.tileCol >= LOUNGE_FROM_COL, 'left the desk it gave up');
  assertSeatsConsistent(os);
});

test('a sofa worker takes a desk that frees up before anyone’s', () => {
  const os = fullOffice();
  os.restAgent(1);
  os.removeAgent(2);
  run(os, 10);
  assert.equal(os.characters.get(3)!.seatId, 'd');
  assert.equal(os.characters.get(1)!.seatId, 'a', 'the resting agent keeps its desk');
});

test('an idle sofa agent takes no desk, and one mapped to the lounge works on its sofa', () => {
  const idle = fullOffice();
  for (const id of [1, 2, 3]) idle.restAgent(id);
  run(idle, 10);
  assert.equal(idle.characters.get(3)!.seatId, 'c');

  const mapped = new OfficeState(office('Lounge'));
  mapped.setAreaMappings({ chill: ['Lounge'] });
  mapped.addAgent(1, undefined, undefined, 'c', true, 'chill');
  run(mapped, 10);
  assert.equal(mapped.characters.get(1)!.seatId, 'c');
});

test('a reconnect with the seats saved before a swap does not undo it', () => {
  const os = fullOffice();
  os.restAgent(1);
  os.restAgent(2);
  run(os, 10);
  assert.equal(os.characters.get(3)!.seatId, 'a');
  os.syncAgent(1, undefined, undefined, 'a');
  os.syncAgent(2, undefined, undefined, 'd');
  os.syncAgent(3, undefined, undefined, 'c');
  assert.deepEqual(
    [1, 2, 3].map((id) => os.characters.get(id)!.seatId),
    ['c', 'd', 'a'],
  );
  assertSeatsConsistent(os);
});

const COMMAND = { label: 'Run the bench', startedAt: 0 };

test('an idle agent with a background command sits at its desk until it ends', () => {
  const os = seatedAgent(office('Lounge'));
  const ch = os.characters.get(1)!;
  os.setAgentActive(1, false);
  run(os, 10);
  assert.ok(ch.loungeSeatId, 'resting in the lounge');

  ch.backgroundCommands = [COMMAND];
  run(os, 10);
  assert.equal(ch.loungeSeatId, null);
  assert.deepEqual([ch.tileCol, ch.tileRow], [1, 1], 'at its desk');
  assert.equal(ch.state, CharacterState.TYPE, 'seated');
  assert.equal(ch.isActive, false, 'still idle');

  ch.backgroundCommands = [];
  run(os, 15);
  assert.ok(ch.tileCol >= LOUNGE_FROM_COL, 'back in the lounge');
});

test('in a full office a background command gets and keeps a desk like work does', () => {
  const os = fullOffice();
  for (const id of [1, 2, 3]) os.restAgent(id);
  os.characters.get(1)!.backgroundCommands = [COMMAND];
  os.characters.get(3)!.backgroundCommands = [COMMAND];
  run(os, 10);
  assert.equal(os.characters.get(1)!.seatId, 'a', 'keeps its desk');
  assert.equal(os.characters.get(3)!.seatId, 'd', 'takes the resting agent’s desk');
  assertSeatsConsistent(os);
});

test('a background command that ends on the way to the desk sends the agent back at once', () => {
  const os = seatedAgent(office('Lounge'));
  const ch = os.characters.get(1)!;
  os.setAgentActive(1, false);
  run(os, 10);
  ch.backgroundCommands = [COMMAND];
  run(os, 0.5);
  assert.equal(ch.state, CharacterState.WALK, 'on its way');
  ch.backgroundCommands = [];
  run(os, 20);
  assert.ok(ch.tileCol >= LOUNGE_FROM_COL, 'back in the lounge');
});
