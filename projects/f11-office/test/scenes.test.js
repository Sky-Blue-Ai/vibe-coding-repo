import test from 'node:test';
import assert from 'node:assert/strict';
import {
  rooftopDestinations, sceneOrder, scenes, seatApproaches, seatsIn, zoneLabelAtFor,
} from '../src/layout.js';
import { createNavigation, sceneNavigations } from '../src/navigation.js';

// C2：天台作为第二场景。场景数据、碰撞网格、座位与出生点都必须各自独立，
// 切换（重新取用对应场景的导航实例）后办公室行为保持不变。

test('scene registry exposes office, office-2f, rooftop and showroom with independent data', () => {
  assert.deepEqual(sceneOrder, ['office', 'office-2f', 'rooftop', 'showroom']);
  for (const id of sceneOrder) {
    const scene = scenes[id];
    assert.equal(scene.id, id);
    assert.ok(scene.label, `${id} needs a label`);
    assert.ok(scene.zones.length >= 1, `${id} needs zones`);
    assert.ok(scene.spawn.length === 2, `${id} needs a spawn point`);
    assert.ok(scene.cameraFloor.length >= 3, `${id} needs a camera floor`);
    assert.equal(Number.isFinite(scene.spawnYaw), true, `${id} needs spawnYaw`);
    for (const zone of scene.zones) {
      assert.ok(zone.floor.length >= 3, `${zone.id} needs a floor polygon`);
      assert.ok(Array.isArray(zone.seats ?? []), `${zone.id} seats must be an array`);
    }
  }
  assert.notEqual(scenes.office.spawn, scenes.rooftop.spawn);
  assert.notEqual(scenes.office.cameraFloor, scenes.rooftop.cameraFloor);
});

test('rooftop spawn and every destination are walkable and reachable from the entry', () => {
  const nav = sceneNavigations.rooftop;
  assert.equal(scenes.rooftop.spawn, rooftopDestinations.entry.point);
  assert.equal(nav.canWalk(...scenes.rooftop.spawn), true, 'rooftop spawn must be walkable');
  for (const [name, destination] of Object.entries(rooftopDestinations)) {
    assert.equal(nav.canWalk(...destination.point), true, `${name} must be walkable`);
    const path = nav.findPath(rooftopDestinations.entry.point, destination.point);
    assert.ok(path.length > 0, `${name} must be reachable from the rooftop entry`);
    const [x, z] = path[path.length - 1];
    assert.ok(Math.hypot(x - destination.point[0], z - destination.point[1]) < 1e-6, `${name} path misses target`);
  }
  assert.equal(zoneLabelAtFor(scenes.rooftop.zones, ...rooftopDestinations.entry.point), rooftopDestinations.entry.label);
});

test('every rooftop seat is reachable from the rooftop entry', () => {
  const nav = sceneNavigations.rooftop;
  const seats = seatsIn(scenes.rooftop.zones);
  assert.ok(seats.size >= 8, 'rooftop should offer plenty of outdoor seating');
  for (const [id, seat] of seats) {
    const approaches = seatApproaches(seat);
    assert.equal(approaches.length, 3, `${id} needs three approach points`);
    const walkable = approaches.filter(([x, z]) => nav.canWalk(x, z));
    assert.ok(walkable.length > 0, `${id} needs a walkable approach`);
    assert.ok(
      walkable.some(([x, z]) => nav.findPath(rooftopDestinations.entry.point, [x, z]).length > 0),
      `${id} needs an approach reachable from the rooftop entry`,
    );
  }
});

test('scene switch rebuilds collision, seats and spawn without cross-contamination', () => {
  const office = sceneNavigations.office;
  const roof = sceneNavigations.rooftop;

  // 同一坐标在两个场景的判定不同，说明碰撞数据没有互相污染：
// 办公室会议桌中心是障碍，天台该处可走；天台餐桌中心是障碍，办公室该处可走。
  assert.equal(office.canWalk(-5.6, -2.95), false);
  assert.equal(roof.canWalk(-5.6, -2.95), true);
  assert.equal(roof.canWalk(-3.55, .2), false);
  assert.equal(office.canWalk(-3.55, .2), true);

  // 各自网格覆盖各自 floor，且两套座位清单完全不同。
  const roofSeats = seatsIn(scenes.rooftop.zones);
  const officeSeats = seatsIn(scenes.office.zones);
  for (const id of roofSeats.keys()) assert.equal(officeSeats.has(id), false, `${id} must be rooftop-only`);
  for (const id of officeSeats.keys()) assert.equal(roofSeats.has(id), false, `${id} must be office-only`);

  // 天台小地图/寻路包围盒来自天台地板，而不是办公室。
  for (const [x, z] of scenes.rooftop.cameraFloor) {
    const column = Math.round((x - roof.grid.originX) / roof.grid.cell);
    const row = Math.round((z - roof.grid.originZ) / roof.grid.cell);
    assert.ok(column >= 0 && column < roof.grid.width, `rooftop x ${x} outside rooftop grid`);
    assert.ok(row >= 0 && row < roof.grid.height, `rooftop z ${z} outside rooftop grid`);
  }
  assert.ok(roof.grid.width < office.grid.width, 'rooftop grid should be smaller than the office grid');
});

test('switching back to the office reproduces the exact pre-switch walkability', () => {
  const samples = [];
  for (let x = -10.5; x <= 10.5; x += .75) {
    for (let z = -6; z <= 6; z += .75) samples.push([x, z]);
  }
  const before = samples.map(([x, z]) => sceneNavigations.office.canWalk(x, z));

  // 模拟切到天台再切回：重新构建两套导航，办公室的判定必须逐点一致。
  const roof = createNavigation(scenes.rooftop.zones);
  assert.ok(roof.grid.width > 0);
  const officeAgain = createNavigation(scenes.office.zones);
  const after = samples.map(([x, z]) => officeAgain.canWalk(x, z));
  assert.deepEqual(after, before);

  // 模块级的办公室导航也没有被天台构建过程改动。
  const afterModule = samples.map(([x, z]) => sceneNavigations.office.canWalk(x, z));
  assert.deepEqual(afterModule, before);
});

test('rooftop string-light poles block their footprints', () => {
  const nav = sceneNavigations.rooftop;
  for (const [x, z] of [[-7.05, 3.55], [7.05, 3.55]]) {
    assert.equal(nav.canWalk(x, z), false, `pole at ${x},${z} must block walking`);
    assert.equal(nav.canWalk(x + .2, z), false, `pole at ${x},${z} needs a real collision box`);
  }
  // 两根立杆之间仍是通行的甲板。
  assert.equal(nav.canWalk(0, 3.55), true);
});

test('rooftop railing and furniture are blocked at their footprints', () => {
  const nav = sceneNavigations.rooftop;
  // 楼梯间、两张餐桌中心、长椅中心、角落花箱都不可走。
  for (const [x, z] of [[0, 4.95], [-3.55, .2], [3.55, .2], [0, -4.15], [-6.9, -4.5]]) {
    assert.equal(nav.canWalk(x, z), false, `${x},${z} should block walking`);
  }
  // 楼层外侧不可走。
  assert.equal(nav.canWalk(20, 20), false);
  assert.equal(nav.canWalk(-8.2, 0), false);
});