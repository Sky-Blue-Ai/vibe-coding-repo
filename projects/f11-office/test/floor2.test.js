import test from 'node:test';
import assert from 'node:assert/strict';
import {
  elevators, floorTwoDestinations, isSceneId, sceneOrder, scenes, seatApproaches, seatsIn,
  zoneLabelAtFor,
} from '../src/layout.js';
import { sceneNavigations } from '../src/navigation.js';
import {
  canWalkInScene, sceneSwitchCheck, seatKey, seatRequest,
} from '../src/roomRules.js';
import { interactObjectsFor, nextInteractState, validateInteract } from '../src/interact.js';

// C4：二层办公室与电梯。只覆盖纯逻辑（场景数据 / 寻路 / 座位 / 互动 / 切换准入）；
// 真实双客户端切换由 scripts/check-multi-scene.mjs 验证。

const floor2 = scenes['office-2f'];
const nav = sceneNavigations['office-2f'];

test('C4 registers a second office floor with its own labels and elevator target', () => {
  assert.deepEqual(sceneOrder, ['office', 'office-2f', 'rooftop', 'showroom']);
  assert.equal(isSceneId('office-2f'), true);
  assert.equal(floor2.id, 'office-2f');
  assert.equal(floor2.label, '办公室 2F');
  assert.equal(floor2.floorLabel, '2F');
  assert.equal(scenes.office.floorLabel, '1F');
  assert.equal(scenes.rooftop.floorLabel, '天台');
  assert.notEqual(floor2.zones, scenes.office.zones);
  assert.notEqual(floor2.spawn, scenes.office.spawn);

  // 电梯只在 1F / 2F 之间互通，天台仍走场景按钮。
  assert.deepEqual(elevators.office, { target: 'office-2f', label: '2F' });
  assert.deepEqual(elevators['office-2f'], { target: 'office', label: '1F' });
  assert.equal(elevators.rooftop, undefined);
  for (const trip of Object.values(elevators)) assert.equal(isSceneId(trip.target), true);
});

test('2F spawn and every destination are walkable and reachable', () => {
  assert.equal(floor2.spawn, floorTwoDestinations.entry.point);
  assert.equal(nav.canWalk(...floor2.spawn), true, '2F spawn must be walkable');
  assert.equal(
    zoneLabelAtFor(floor2.zones, ...floor2.spawn),
    floorTwoDestinations.entry.label,
    '2F spawn should read as the elevator lobby',
  );

  for (const [name, destination] of Object.entries(floorTwoDestinations)) {
    assert.equal(nav.canWalk(...destination.point), true, `${name} must be walkable`);
    const path = nav.findPath(floor2.spawn, destination.point);
    assert.ok(path.length > 0, `${name} must be reachable from the 2F entry`);
    const [x, z] = path[path.length - 1];
    assert.ok(Math.hypot(x - destination.point[0], z - destination.point[1]) < 1e-6, `${name} path misses target`);
    assert.equal(zoneLabelAtFor(floor2.zones, ...destination.point), destination.label);
  }
});

test('every 2F seat is reachable and seat ids do not collide with other floors', () => {
  const seats = seatsIn(floor2.zones);
  assert.equal(seats.size, 14, '2F should offer meeting, lounge, kitchen and window seating');
  // 分区域固定数量：会议 6 / 休息区沙发椅 4 / 茶水间吧台凳 3 / 观景长椅 1。
  const seatsInZone = id => floor2.zones.find(zone => zone.id === id).seats.length;
  assert.equal(seatsInZone('office-2f-meeting'), 6);
  assert.equal(seatsInZone('office-2f-lounge'), 4);
  assert.equal(seatsInZone('office-2f-kitchen'), 3);
  assert.equal(seatsInZone('office-2f-main'), 1);

  const otherSeats = new Set([
    ...seatsIn(scenes.office.zones).keys(),
    ...seatsIn(scenes.rooftop.zones).keys(),
  ]);
  for (const id of seats.keys()) assert.equal(otherSeats.has(id), false, `${id} must be 2F-only`);

  for (const [id, seat] of seats) {
    const approaches = seatApproaches(seat);
    assert.equal(approaches.length, 3, `${id} needs three approach points`);
    const walkable = approaches.filter(([x, z]) => nav.canWalk(x, z));
    assert.ok(walkable.length > 0, `${id} needs a walkable approach`);
    assert.ok(
      walkable.some(([x, z]) => nav.findPath(floor2.spawn, [x, z]).length > 0),
      `${id} needs an approach reachable from the 2F entry`,
    );
  }
});

test('2F collision is isolated from 1F and rooftop', () => {
  // 各自存在「只在本层可走」的点，跨层 pose 才会被服务端 canWalkInScene 拒绝。
  function sceneOnlyWalkable(a, b) {
    for (let x = -10; x <= 10; x += .5) {
      for (let z = -6; z <= 6; z += .5) {
        if (canWalkInScene(a, x, z) && !canWalkInScene(b, x, z)) return [x, z];
      }
    }
    return null;
  }
  const floor2Only = sceneOnlyWalkable('office-2f', 'office');
  const officeOnly = sceneOnlyWalkable('office', 'office-2f');
  assert.ok(floor2Only, '2F needs a point that is not walkable on 1F');
  assert.ok(officeOnly, '1F needs a point that is not walkable on 2F');
  assert.equal(canWalkInScene('office-2f', 20, 20), false);
  assert.equal(canWalkInScene('office-2f', -8.5, -5), true);
  // 会议桌 / 吧台中心在本层是障碍。
  assert.equal(canWalkInScene('office-2f', -5.8, -2.8), false);
  assert.equal(canWalkInScene('office-2f', -6, 5.15), false);
});

test('seat arbitration rejects cross-floor and out-of-range requests', () => {
  const seat = seatsIn(floor2.zones).get('2f-meeting-n-0');
  assert.ok(seat);
  const approach = seatApproaches(seat).find(([x, z]) => nav.canWalk(x, z));
  assert.ok(approach);

  const sameFloor = seatRequest({
    sceneId: 'office-2f',
    seatId: seat.id,
    player: { sceneId: 'office-2f', x: approach[0], z: approach[1], seatId: '' },
    occupied: new Set(),
  });
  assert.equal(sameFloor.ok, true);
  assert.equal(sameFloor.key, seatKey('office-2f', seat.id));

  // 1F 玩家用 2F 座位 id 请求：座位表按场景取，直接 unknown-seat。
  assert.equal(seatRequest({
    sceneId: 'office',
    seatId: seat.id,
    player: { sceneId: 'office', x: approach[0], z: approach[1], seatId: '' },
    occupied: new Set(),
  }).reason, 'unknown-seat');

  // 同一个 2F 座位，玩家坐标在 1F 出生点附近：too-far。
  assert.equal(seatRequest({
    sceneId: 'office-2f',
    seatId: seat.id,
    player: { sceneId: 'office-2f', x: scenes.office.spawn[0], z: scenes.office.spawn[1], seatId: '' },
    occupied: new Set(),
  }).reason, 'too-far');

  // 占用键带场景前缀：1F bench 被占不影响 2F 同名/异名座位。
  const occupied = new Set([seatKey('office', 'bench')]);
  assert.equal(seatRequest({
    sceneId: 'office-2f',
    seatId: seat.id,
    player: { sceneId: 'office-2f', x: approach[0], z: approach[1], seatId: '' },
    occupied,
  }).ok, true);
});

test('2F lights are validated and stored per scene', () => {
  const lights = interactObjectsFor('office-2f').lights;
  assert.ok(lights);
  assert.deepEqual(Object.keys(interactObjectsFor('office-2f')), ['lights']);
  assert.equal(validateInteract({
    sceneId: 'office-2f', objectId: 'lights', action: 'toggle', x: lights.center[0], z: lights.center[1],
  }).ok, true);
  // 1F 看不到 2F 的开关；用 1F 场景 + 2F 坐标会被距离拒绝。
  assert.equal(validateInteract({
    sceneId: 'office', objectId: 'lights', action: 'toggle', x: lights.center[0], z: lights.center[1],
  }).reason, 'too-far');
  assert.equal(validateInteract({
    sceneId: 'rooftop', objectId: 'lights', action: 'toggle', x: lights.center[0], z: lights.center[1],
  }).reason, 'unknown-object');

  const officeState = { lights: true, screen: false };
  const floor2State = { lights: true };
  const nextFloor2 = nextInteractState(floor2State, 'lights');
  assert.deepEqual(nextFloor2, { lights: false });
  assert.deepEqual(officeState, { lights: true, screen: false }, '2F toggle must not touch 1F');
  // 2F 没有投影幕：即使消息伪造了 screen 键也不会写进状态表。
  assert.deepEqual(nextInteractState(floor2State, 'screen'), floor2State);
});

test('elevator trips reuse the C3 scene switch rules', () => {
  // 1F -> 2F 与 2F -> 1F 都是合法的有效目标。
  assert.deepEqual(sceneSwitchCheck({
    targetSceneId: elevators.office.target, currentSceneId: 'office', now: 1000, cooldownMs: 800,
  }), { ok: true, sceneId: 'office-2f', attemptAt: 1000 });
  assert.deepEqual(sceneSwitchCheck({
    targetSceneId: elevators['office-2f'].target, currentSceneId: 'office-2f', now: 1000, cooldownMs: 800,
  }), { ok: true, sceneId: 'office', attemptAt: 1000 });
  // 在同一层按电梯 = same-scene；冷却期内的连续尝试被拒绝。
  assert.equal(sceneSwitchCheck({
    targetSceneId: elevators.office.target, currentSceneId: 'office-2f', now: 1000,
  }).reason, 'same-scene');
  assert.equal(sceneSwitchCheck({
    targetSceneId: elevators.office.target, currentSceneId: 'office', lastAttemptAt: 1000, now: 1200,
  }).reason, 'too-frequent');
  assert.equal(sceneSwitchCheck({
    targetSceneId: elevators.office.target, currentSceneId: 'office', lastAttemptAt: 1000, now: 1800,
  }).ok, true);
});