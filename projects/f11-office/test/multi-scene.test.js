import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isSceneId, sceneOrder, scenePlayers, scenes, seatApproaches, seatsIn,
} from '../src/layout.js';
import {
  interactObjectsFor, nextInteractState, validateInteract,
} from '../src/interact.js';
import {
  canWalkInScene, occupiedInScene, resolveSpawnFor, sceneStateDefaults, sceneSwitchCheck,
  seatKey, seatRequest, spawnCandidates, spawnFallbacks, spawnFor,
} from '../src/roomRules.js';
import { sceneNavigations } from '../src/navigation.js';

// C3：同一房间内多场景。以下测试只覆盖服务端/客户端共用的纯逻辑：
// 场景白名单、按场景出生、按场景座位仲裁、按场景互动状态。

test('scene ids are validated against the whitelist', () => {
  assert.deepEqual(sceneOrder, ['office', 'office-2f', 'rooftop', 'showroom']);
  for (const id of sceneOrder) assert.equal(isSceneId(id), true);
  assert.equal(isSceneId('lobby'), false);
  assert.equal(isSceneId('toString'), false);
  assert.equal(isSceneId(''), false);
  assert.equal(isSceneId(null), false);
  assert.equal(isSceneId(undefined), false);
});

test('navigation instances are generated from sceneOrder', () => {
  // C4 扩展点：新增场景登记到 sceneOrder / scenes 后，导航自动生成。
  assert.deepEqual(Object.keys(sceneNavigations), sceneOrder);
  for (const id of sceneOrder) {
    assert.equal(typeof sceneNavigations[id].canWalk, 'function');
    assert.equal(typeof sceneNavigations[id].findPath, 'function');
  }
});

test('each scene spawns 24 distinct, walkable players without cross-scene blocking', () => {
  for (const sceneId of sceneOrder) {
    const placed = [];
    for (let i = 0; i < 24; i++) {
      const players = placed.map(([x, z]) => ({ sceneId, x, z }));
      const [x, z] = spawnFor(sceneId, players);
      assert.equal(canWalkInScene(sceneId, x, z), true, `${sceneId} spawn ${i} must be walkable`);
      assert.ok(
        placed.every(([px, pz]) => Math.hypot(px - x, pz - z) >= .54),
        `${sceneId} spawn ${i} must not overlap`,
      );
      placed.push([x, z]);
    }
    assert.equal(new Set(placed.map(([x, z]) => `${x},${z}`)).size, 24);
    assert.deepEqual(placed[0], scenes[sceneId].spawn);
  }

  // 另一个场景的玩家不参与本场景的出生点避让。
  const [x, z] = scenes.rooftop.spawn;
  assert.deepEqual(
    spawnFor('rooftop', [{ sceneId: 'office', x, z }]),
    scenes.rooftop.spawn,
  );
  // 同场景玩家占了出生点时才换下一个候选。
  assert.notDeepEqual(
    spawnFor('rooftop', [{ sceneId: 'rooftop', x, z }]),
    scenes.rooftop.spawn,
  );
});

test('seat arbitration uses the player scene and separates occupancy keys', () => {
  for (const sceneId of sceneOrder) {
    const seats = seatsIn(scenes[sceneId].zones);
    const seatId = seats.keys().next().value;
    const seat = seats.get(seatId);
    const approach = seatApproaches(seat)
      .find(([x, z]) => sceneNavigations[sceneId].canWalk(x, z));
    assert.ok(approach, `${sceneId} seat ${seatId} needs a walkable approach`);

    const result = seatRequest({
      sceneId,
      seatId,
      player: { sceneId, x: approach[0], z: approach[1], seatId: '' },
      occupied: new Set(),
    });
    assert.equal(result.ok, true, `${sceneId} seat should accept a nearby player`);
    assert.equal(result.key, seatKey(sceneId, seat.id));

    // 同一座位 id 在另一个场景不属于该场景，直接拒绝。
    const otherScene = sceneOrder.find(id => id !== sceneId);
    const foreign = seatRequest({
      sceneId: otherScene,
      seatId,
      player: { sceneId: otherScene, x: approach[0], z: approach[1], seatId: '' },
      occupied: new Set(),
    });
    assert.equal(foreign.ok, false);
    assert.equal(foreign.reason, 'unknown-seat');
  }

  // 占用键带场景前缀：办公室 bench 被占不影响天台的 roof-bench。
  const officeBench = seatsIn(scenes.office.zones).get('bench');
  const roofBench = seatsIn(scenes.rooftop.zones).get('roof-bench');
  assert.ok(officeBench && roofBench);
  const occupied = new Set([seatKey('office', 'bench')]);
  const roofApproach = seatApproaches(roofBench)
    .find(([x, z]) => sceneNavigations.rooftop.canWalk(x, z));
  const roofResult = seatRequest({
    sceneId: 'rooftop',
    seatId: 'roof-bench',
    player: { sceneId: 'rooftop', x: roofApproach[0], z: roofApproach[1], seatId: '' },
    occupied,
  });
  assert.equal(roofResult.ok, true);
  assert.notEqual(seatKey('office', 'bench'), seatKey('rooftop', 'roof-bench'));

  // 已坐下 / 距离过远 / 已占用都要拒绝。
  assert.equal(seatRequest({
    sceneId: 'office', seatId: 'bench',
    player: { sceneId: 'office', x: 0, z: 0, seatId: 'desk-0' }, occupied: new Set(),
  }).reason, 'already-seated');
  assert.equal(seatRequest({
    sceneId: 'office', seatId: 'bench',
    player: { sceneId: 'office', x: 0, z: 0, seatId: '' }, occupied: new Set(),
  }).reason, 'too-far');
  assert.equal(seatRequest({
    sceneId: 'office', seatId: 'bench',
    player: { sceneId: 'office', x: 0, z: 0, seatId: '' },
    occupied: new Set([seatKey('office', 'bench')]),
  }).reason, 'occupied');
});

test('interaction state is grouped by scene', () => {
  assert.deepEqual(Object.keys(interactObjectsFor('office')).sort(), ['coffee', 'lights', 'screen', 'water']);
  assert.deepEqual(interactObjectsFor('rooftop'), {});
  assert.deepEqual(interactObjectsFor('unknown'), {});

  // 办公室的物件不能用天台坐标 / 天台场景校验。
  assert.equal(validateInteract({
    sceneId: 'rooftop', objectId: 'lights', action: 'toggle', x: 4.5, z: 5.79,
  }).reason, 'unknown-object');
  assert.equal(validateInteract({
    sceneId: 'office', objectId: 'lights', action: 'toggle', x: 4.5, z: 5.79,
  }).ok, true);

  // 每个场景的状态表只包含自己声明的 state 物件，默认值互不影响。
  const states = { office: sceneStateDefaults('office'), floor2: sceneStateDefaults('office-2f') };
  assert.deepEqual(states.office, { lights: true, screen: false });
  assert.deepEqual(states.floor2, { lights: true });
  states.office = nextInteractState(states.office, 'lights');
  assert.deepEqual(states.office, { lights: false, screen: false });
  assert.deepEqual(states.floor2, { lights: true });
  states.floor2 = nextInteractState(states.floor2, 'lights');
  assert.deepEqual(states.floor2, { lights: false });
  assert.deepEqual(states.office, { lights: false, screen: false });
  // 天台没有 state 物件：toggle 是 no-op，也不会凭空长出办公室的键。
  const rooftop = sceneStateDefaults('rooftop');
  assert.deepEqual(rooftop, {});
  assert.equal(nextInteractState(rooftop, 'screen'), rooftop);
  assert.equal(nextInteractState(rooftop, 'lights'), rooftop);
});

test('scene switch validation covers whitelist, same-scene and cooldown', () => {
  // unknown / same 是廉价拒绝，即使刚尝试过也优先返回，不占冷却。
  assert.equal(sceneSwitchCheck({
    targetSceneId: 'lobby', currentSceneId: 'office', lastAttemptAt: 1000, now: 1001,
  }).reason, 'unknown-scene');
  assert.equal(sceneSwitchCheck({
    targetSceneId: 'office', currentSceneId: 'office', lastAttemptAt: 1000, now: 1001,
  }).reason, 'same-scene');
  assert.equal(sceneSwitchCheck({
    targetSceneId: 'rooftop', currentSceneId: 'office', lastAttemptAt: 1000, now: 1200, cooldownMs: 800,
  }).reason, 'too-frequent');
  assert.deepEqual(sceneSwitchCheck({
    targetSceneId: 'rooftop', currentSceneId: 'office', lastAttemptAt: 1000, now: 1800, cooldownMs: 800,
  }), { ok: true, sceneId: 'rooftop', attemptAt: 1800 });
  // 旧字段名 lastSwitchedAt 仍兼容。
  assert.deepEqual(sceneSwitchCheck({
    targetSceneId: 'rooftop', currentSceneId: 'office', lastSwitchedAt: 1000, now: 1800, cooldownMs: 800,
  }), { ok: true, sceneId: 'rooftop', attemptAt: 1800 });
  // attemptAt 由调用方记账：即使随后 spawn 失败，下一次重试同样受冷却。
  const attempt = sceneSwitchCheck({
    targetSceneId: 'rooftop', currentSceneId: 'office', now: 5000, cooldownMs: 800,
  });
  assert.deepEqual(attempt, { ok: true, sceneId: 'rooftop', attemptAt: 5000 });
  assert.equal(sceneSwitchCheck({
    targetSceneId: 'rooftop', currentSceneId: 'office',
    lastAttemptAt: attempt.attemptAt, now: 5600, cooldownMs: 800,
  }).reason, 'too-frequent');
});

test('spawnFor returns null when every candidate is taken or unwalkable', () => {
  // 占领所有候选点：任何候选都至少有同场景玩家在 0m 内，不能再生硬回退到
  // scene.spawn（可能重叠 / 不可走）。
  const candidates = [...spawnCandidates('rooftop'), ...spawnFallbacks('rooftop')];
  const players = candidates.map(([x, z]) => ({ sceneId: 'rooftop', x, z }));
  assert.equal(spawnFor('rooftop', players), null);
  assert.deepEqual(resolveSpawnFor('rooftop', players), { ok: false, reason: 'scene-unavailable' });
  // switch-scene 使用自己的失败原因。
  assert.deepEqual(
    resolveSpawnFor('rooftop', players, 'scene-unwalkable'),
    { ok: false, reason: 'scene-unwalkable' },
  );
  // 只有其他场景玩家时不参与避让，仍能正常出生。
  const otherScene = candidates.map(([x, z]) => ({ sceneId: 'office', x, z }));
  assert.deepEqual(resolveSpawnFor('rooftop', otherScene), {
    ok: true, spawn: scenes.rooftop.spawn,
  });
  assert.equal(occupiedInScene('rooftop', otherScene, scenes.rooftop.spawn), false);
  assert.equal(occupiedInScene('rooftop', players, scenes.rooftop.spawn), true);
});

test('scenePlayers filters peers by sceneId and defaults legacy players to office', () => {
  const players = [
    ['a', { sceneId: 'office', x: 1 }],
    ['b', { sceneId: 'rooftop', x: 2 }],
    ['c', { x: 3 }],
  ];
  assert.deepEqual(scenePlayers(players, 'office').map(([id]) => id), ['a', 'c']);
  assert.deepEqual(scenePlayers(players, 'rooftop').map(([id]) => id), ['b']);
  // Map 也可以直接传。
  const map = new Map(players);
  assert.deepEqual(scenePlayers(map, 'rooftop').map(([id]) => id), ['b']);
});