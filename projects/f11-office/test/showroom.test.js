import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  sceneOrder, sceneThemes, scenes, seatApproaches, seatsIn, tourWaypointsOf,
} from '../src/layout.js';
import { interactObjectsFor, validateInteract } from '../src/interact.js';
import { seatRequest } from '../src/roomRules.js';
import { sceneNavigations } from '../src/navigation.js';

// S3b：展厅是一个纯 JSON 场景（build: 'zones'）。这些测试锁定「换配置 =
// 新空间」的可验收部分：展位 / 导览 / 座位 / 互动 / 主题都来自配置，且可达。

const here = dirname(fileURLToPath(import.meta.url));
const showroom = scenes.showroom;
const zone = showroom.zones[0];
const nav = sceneNavigations.showroom;
const entry = showroom.destinations.entry.point;

function walkableNear([x, z], radius) {
  for (let angle = 0; angle < Math.PI * 2; angle += Math.PI / 12) {
    for (let distance = .35; distance <= radius; distance += .15) {
      const point = [x + Math.cos(angle) * distance, z + Math.sin(angle) * distance];
      if (nav.canWalk(...point) && nav.findPath(entry, point).length > 0) return point;
    }
  }
  return null;
}

test('showroom is registered from JSON and has its own theme tokens', () => {
  assert.ok(sceneOrder.includes('showroom'));
  assert.deepEqual(sceneOrder, ['office', 'office-2f', 'rooftop', 'showroom']);
  assert.equal(showroom.build, 'zones');
  assert.equal(sceneThemes.showroom.brand.name, 'F11 设计周');
  assert.match(sceneThemes.showroom.palette.accent, /^#[0-9a-f]{6}$/);
  // 品牌 token 与办公室不同，切到展厅时状态栏 / CSS 变量会一起变化。
  assert.notEqual(sceneThemes.showroom.palette.accent, sceneThemes.office.palette.accent);
  assert.notEqual(sceneThemes.showroom.brand.name, sceneThemes.office.brand.name);
});

test('showroom declares 4–6 booths built from existing furniture kinds', () => {
  const furniture = zone.furniture;
  const ofKind = kind => furniture.filter(item => item.kind === kind);
  assert.ok(ofKind('booth').length >= 4 && ofKind('booth').length <= 6);
  assert.equal(ofKind('booth').length, 4);
  // 背板 + 台面（booth 内部几何）、海报、聚光灯具都来自 S3a 注册表。
  assert.equal(ofKind('poster').length, 4);
  assert.equal(ofKind('lamp').length, 4);
  assert.ok(furniture.every(item => item.kind in {
    booth: 1, poster: 1, lamp: 1, counter: 1, kiosk: 1, rug: 1, planter: 1,
  }));
});

test('every showroom destination and tour stop is walkable and reachable', () => {
  assert.ok(Object.keys(showroom.destinations).length >= 3);
  assert.ok(Object.keys(showroom.destinations).length <= 4);
  assert.equal(showroom.destinations.entry.point, showroom.spawn);
  for (const [id, destination] of Object.entries(showroom.destinations)) {
    assert.equal(nav.canWalk(...destination.point), true, `${id} must be walkable`);
    assert.ok(nav.findPath(entry, destination.point).length > 0, `${id} must be reachable`);
  }

  const tour = tourWaypointsOf(showroom);
  assert.ok(tour.length >= 3 && tour.length <= 4);
  for (const stop of tour) {
    assert.ok(stop.label, `${stop.id} needs a label`);
    assert.equal(nav.canWalk(...stop.point), true, `${stop.id} must be walkable`);
    assert.ok(nav.findPath(entry, stop.point).length > 0, `${stop.id} must be reachable`);
  }
});

test('every booth has a seat and a reachable spotlight interaction', () => {
  const seats = seatsIn(showroom.zones);
  const interactions = interactObjectsFor('showroom');
  assert.equal(seats.size, 4);
  assert.equal(Object.keys(interactions).length, 4);

  for (const [id, seat] of seats) {
    const approaches = seatApproaches(seat);
    assert.equal(approaches.length, 3, `${id} needs three approach points`);
    const reachable = approaches.filter(([x, z]) => nav.canWalk(x, z)
      && nav.findPath(entry, [x, z]).length > 0);
    assert.ok(reachable.length > 0, `${id} needs a reachable approach`);
    const [x, z] = reachable[0];
    const result = seatRequest({
      sceneId: 'showroom',
      seatId: id,
      player: { sceneId: 'showroom', x, z, seatId: '' },
      occupied: new Set(),
    });
    assert.equal(result.ok, true, `${id} should accept a nearby player`);
  }

  for (const [id, interaction] of Object.entries(interactions)) {
    assert.equal(interaction.kind, 'state', `${id} spotlight is a persisted toggle`);
    assert.deepEqual(interaction.actions, ['toggle']);
    assert.ok(interaction.center, `${id} needs a center`);
    const point = walkableNear(interaction.center, interaction.radius ?? 2);
    assert.ok(point, `${id} needs a walkable point inside its interaction radius`);
    assert.equal(validateInteract({
      sceneId: 'showroom', objectId: id, action: 'toggle', x: point[0], z: point[1],
    }).ok, true, `${id} should accept toggle within its radius`);
  }
});

test('scene buttons are generated from sceneOrder, not static HTML', () => {
  const html = readFileSync(join(here, '..', 'index.html'), 'utf8');
  const sdk = readFileSync(join(here, '..', 'src', 'sdk', 'createSpace.js'), 'utf8');
  // 静态按钮一旦回归，新增场景就必须手工改 HTML；这里锁定动态生成契约。
  assert.doesNotMatch(html, /id="scene-(office|office-2f|rooftop|showroom)"/);
  assert.doesNotMatch(html, /id="go-reception"|id="go-pantry"/);
  assert.match(html, /id="scene-tools"/);
  assert.match(html, /id="zone-tools"/);
  assert.doesNotMatch(sdk, /id="scene-(office|office-2f|rooftop|showroom)"/);
  assert.match(sdk, /for \(const id of sceneOrder\)/);
});