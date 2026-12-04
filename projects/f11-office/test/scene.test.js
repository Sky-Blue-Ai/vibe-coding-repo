import test from 'node:test';
import assert from 'node:assert/strict';
import {
  destinations, floorBounds, inside, seatApproaches, seatsById, zoneLabelAt, zones,
} from '../src/layout.js';
import { canWalk, findPath, grid } from '../src/navigation.js';

test('layout exposes a consistent zone contract', () => {
  assert.ok(zones.length >= 1);
  for (const zone of zones) {
    assert.ok(zone.id, 'zone needs an id');
    assert.ok(zone.floor.length >= 3, `${zone.id} needs a floor polygon`);
    assert.ok(Array.isArray(zone.seats ?? []), `${zone.id} seats must be an array`);
    for (const seat of zone.seats ?? []) {
      assert.equal(seatsById.get(seat.id), seat, `seat ${seat.id} must be registered`);
    }
  }
});

test('canWalk matches the known office layout', () => {
  assert.equal(canWalk(destinations.entry.point[0], destinations.entry.point[1]), true);
  assert.equal(canWalk(destinations.meeting.point[0], destinations.meeting.point[1]), true);
  assert.equal(canWalk(destinations.desks.point[0], destinations.desks.point[1]), true);
  // 会议桌中心、工位桌中心、绿植中心都是障碍物。
  assert.equal(canWalk(-5.6, -2.95), false);
  assert.equal(canWalk(1, -4.3), false);
  assert.equal(canWalk(9.15, 2), false);
  // 外墙以外不可走。
  assert.equal(canWalk(20, 20), false);
});

test('every seat can be reached from its approaches', () => {
  assert.ok(seatsById.size >= 15);
  for (const [id, seat] of seatsById) {
    const approaches = seatApproaches(seat);
    assert.equal(approaches.length, 3, `${id} needs three approach points`);
    assert.ok(approaches.some(([x, z]) => canWalk(x, z)), `${id} needs a walkable approach`);
  }
});

test('A* reaches every destination from the entry', () => {
  for (const [name, destination] of Object.entries(destinations)) {
    const path = findPath(destinations.entry.point, destination.point);
    assert.ok(path.length > 0, `no path to ${name}`);
    const [x, z] = path[path.length - 1];
    assert.ok(Math.hypot(x - destination.point[0], z - destination.point[1]) < 1e-6, `path to ${name} misses target`);
  }
});

test('the walkable grid covers every zone floor', () => {
  const bounds = floorBounds();
  assert.ok(grid.width > 0 && grid.height > 0);
  for (const zone of zones) {
    for (const [x, z] of zone.floor) {
      const column = Math.round((x - grid.originX) / grid.cell);
      const row = Math.round((z - grid.originZ) / grid.cell);
      assert.ok(column >= -1 && column <= grid.width, `${zone.id} x ${x} outside grid`);
      assert.ok(row >= -1 && row <= grid.height, `${zone.id} z ${z} outside grid`);
      assert.ok(x >= bounds.minX && x <= bounds.maxX && z >= bounds.minZ && z <= bounds.maxZ);
    }
  }
});

test('server spawns fit 24 players without overlap', () => {
  // 与 server/office-room.js 的 onJoin 公式保持一致。
  const [entryX, entryZ] = destinations.entry.point;
  const spawns = Array.from({ length: 24 }, (_, i) => [entryX - i % 6 * .72, entryZ + Math.floor(i / 6) * .55]);
  const taken = [];
  for (let i = 0; i < 24; i++) {
    const spot = spawns.find(([x, z]) => canWalk(x, z)
      && taken.every(([tx, tz]) => Math.hypot(tx - x, tz - z) >= .54))
      ?? destinations.entry.point;
    taken.push(spot);
  }
  assert.equal(new Set(taken.map(([x, z]) => `${x},${z}`)).size, 24, 'spawns must be distinct');
  for (let i = 0; i < taken.length; i++) {
    assert.ok(canWalk(...taken[i]), `spawn ${i} is not walkable`);
    for (let j = i + 1; j < taken.length; j++) {
      assert.ok(Math.hypot(taken[i][0] - taken[j][0], taken[i][1] - taken[j][1]) >= .54, `spawns ${i}/${j} overlap`);
    }
  }
});

test('status labels follow the zone data', () => {
  assert.equal(zoneLabelAt(...destinations.entry.point), destinations.entry.label);
  assert.equal(zoneLabelAt(-5.6, -.3), destinations.meeting.label);
  assert.equal(zoneLabelAt(5, -1), destinations.desks.label);
});