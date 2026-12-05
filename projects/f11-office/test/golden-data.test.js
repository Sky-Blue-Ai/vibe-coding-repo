import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  conference, desks, floor, floorTwoLayout, meeting, planters, rooftopLayout,
  sceneOrder, scenes, workArea,
} from '../src/layout.js';
import { interactObjectsFor } from '../src/interact.js';
import { canWalkInScene } from '../src/roomRules.js';

// S1b：关键派生值与固定采样集的 committed golden。
// 数据外置后，这些值来自 config/scenes/*.json + builder 适配公式；一旦
// 加载 / 适配逻辑改动，必须显式更新 golden，而不是让视觉或碰撞悄悄漂移。

const here = dirname(fileURLToPath(import.meta.url));
const golden = JSON.parse(readFileSync(join(here, 'golden', 'layout.golden.json'), 'utf8'));

test('derived office / rooftop / floor-two geometry matches the committed golden', () => {
  assert.deepEqual({
    spawn: Object.fromEntries(sceneOrder.map(id => [id, scenes[id].spawn])),
    floor,
    meeting,
    workArea,
    desks,
    conference,
    planters,
    rooftopLayout,
    floorTwoLayout,
    interactables: Object.fromEntries(sceneOrder.map(id => [
      id,
      Object.fromEntries(Object.entries(interactObjectsFor(id)).map(([objectId, object]) => [
        objectId,
        { center: object.center, radius: object.radius ?? null },
      ])),
    ])),
  }, {
    spawn: golden.spawn,
    floor: golden.floor,
    meeting: golden.meeting,
    workArea: golden.workArea,
    desks: golden.desks,
    conference: golden.conference,
    planters: golden.planters,
    rooftopLayout: golden.rooftopLayout,
    floorTwoLayout: golden.floorTwoLayout,
    interactables: golden.interactables,
  });
});

test('fixed canWalk sample grid matches the committed golden per scene', () => {
  for (const sceneId of sceneOrder) {
    const sampled = [];
    for (let x = -10; x <= 10; x += 1) {
      for (let z = -6; z <= 6; z += 1) {
        if (canWalkInScene(sceneId, x, z)) sampled.push([x, z]);
      }
    }
    assert.deepEqual(sampled, golden.canWalk[sceneId], `${sceneId} canWalk samples changed`);
  }
});

test('golden includes every scene and every interactable center', () => {
  assert.deepEqual(Object.keys(golden.spawn), sceneOrder);
  assert.deepEqual(Object.keys(golden.canWalk), sceneOrder);
  for (const sceneId of sceneOrder) {
    assert.deepEqual(
      Object.keys(golden.interactables[sceneId]),
      Object.keys(interactObjectsFor(sceneId)),
      `${sceneId} interactable set changed`,
    );
  }
});