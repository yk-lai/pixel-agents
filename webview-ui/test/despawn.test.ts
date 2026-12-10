/** custom: which selected agents Delete may send away (office/despawn.ts). */

import assert from 'node:assert/strict';

import { test } from 'vitest';

import { canDespawn, isDespawnKey } from '../src/office/despawn.js';
import type { Character, ToolActivity } from '../src/office/types.js';

const idle = {
  isSubagent: false,
  matrixEffect: null,
  isActive: false,
  bubbleType: null,
} as unknown as Character;

test('an idle agent can be despawned', () => {
  assert.equal(canDespawn(idle, []), true);
  assert.equal(canDespawn(idle, [{ toolId: 't', status: 'Reading a', done: true }]), true);
});

test('a busy, waiting or helped agent cannot', () => {
  const open: ToolActivity[] = [{ toolId: 't', status: 'Reading a', done: false }];
  assert.equal(canDespawn({ ...idle, isActive: true }, []), false);
  assert.equal(canDespawn(idle, open), false);
  assert.equal(canDespawn({ ...idle, bubbleType: 'permission' }, []), false);
  assert.equal(canDespawn({ ...idle, helpersWorking: true }, []), false);
  assert.equal(canDespawn({ ...idle, isSubagent: true }, []), false);
  assert.equal(canDespawn({ ...idle, matrixEffect: 'spawn' } as Character, []), false);
  assert.equal(canDespawn(undefined, []), false);
});

test('Delete and Backspace are the gesture, not with a modifier', () => {
  const k = (key: string, mod = false) => ({ key, metaKey: mod, ctrlKey: false, altKey: false });
  assert.equal(isDespawnKey(k('Delete')), true);
  assert.equal(isDespawnKey(k('Backspace')), true);
  assert.equal(isDespawnKey(k('Backspace', true)), false);
  assert.equal(isDespawnKey(k('x')), false);
});
