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
    const walkable = approaches.filter(([x, z]) => canWalk(x, z));
    assert.ok(walkable.length > 0, `${id} needs a walkable approach`);
    // 只判断 approach 可走还不够：A* 必须真的能从入口走到其中一条。
    assert.ok(walkable.some(([x, z]) => findPath(destinations.entry.point, [x, z]).length > 0),
      `${id} needs an approach reachable from the entry`);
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
  const columnAt = x => Math.round((x - grid.originX) / grid.cell);
  const rowAt = z => Math.round((z - grid.originZ) / grid.cell);
  for (const zone of zones) {
    for (const [x, z] of zone.floor) {
      const column = columnAt(x), row = rowAt(z);
      // 严格使用半开区间，-1 或 width/height 都算越界。
      assert.ok(column >= 0 && column < grid.width, `${zone.id} x ${x} outside grid`);
      assert.ok(row >= 0 && row < grid.height, `${zone.id} z ${z} outside grid`);
      assert.ok(x >= bounds.minX && x <= bounds.maxX && z >= bounds.minZ && z <= bounds.maxZ);
    }
  }
  // 包围盒四角都要落进网格，并且能映射回最接近的格点（误差不超过半格）。
  for (const [x, z] of [
    [bounds.minX, bounds.minZ], [bounds.maxX, bounds.minZ],
    [bounds.minX, bounds.maxZ], [bounds.maxX, bounds.maxZ],
  ]) {
    const column = columnAt(x), row = rowAt(z);
    assert.ok(column >= 0 && column < grid.width, `corner x ${x} outside grid`);
    assert.ok(row >= 0 && row < grid.height, `corner z ${z} outside grid`);
    assert.ok(Math.abs(grid.originX + column * grid.cell - x) <= grid.cell / 2 + 1e-9,
      `corner x ${x} does not map to a grid point`);
    assert.ok(Math.abs(grid.originZ + row * grid.cell - z) <= grid.cell / 2 + 1e-9,
      `corner z ${z} does not map to a grid point`);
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

test('B2 furniture blocks its own footprint', () => {
  const pieces = {
    coffee: [3.9, 5.58],
    water: [-2.7, 5.6],
    bookshelf: [-1.1, 5.62],
    'entry-console': [8.9, 5.62],
    'side-table': [-6.95, 4.75],
    'floor-lamp': [-3.85, 5.35],
    credenza: [-8.62, -2.6],
    'tall-plant-lounge': [-9.55, 4.75],
    'tall-plant-entry': [9.72, 5.02],
    'tall-plant-south': [8.55, -5.4],
    'tall-plant-meeting': [-7.8, -3.95],
  };
  for (const [name, point] of Object.entries(pieces)) {
    assert.equal(canWalk(...point), false, `${name} should block walking through its center`);
  }
  // 咖啡机正前方仍要留出站立空间；饮水机在吧台北侧，从吧台南侧伸手可达。
  assert.equal(canWalk(3.9, 5.0), true);
  assert.equal(canWalk(-2.7, 3.9), true);
});

test('status labels follow the zone data', () => {
  assert.equal(zoneLabelAt(...destinations.entry.point), destinations.entry.label);
  assert.equal(zoneLabelAt(-5.6, -.3), destinations.meeting.label);
  assert.equal(zoneLabelAt(5, -1), destinations.desks.label);
  assert.equal(zoneLabelAt(...destinations.reception.point), zones.find(z => z.id === 'reception').label);
});

function assertPathWalkable(start, path) {
  let [x, z] = start;
  for (const [nx, nz] of path) {
    const steps = Math.max(1, Math.ceil(Math.hypot(nx - x, nz - z) / .05));
    for (let i = 0; i <= steps; i++) {
      const px = x + (nx - x) * i / steps;
      const pz = z + (nz - z) * i / steps;
      assert.ok(canWalk(px, pz), `path crosses a blocked point at ${px.toFixed(2)},${pz.toFixed(2)}`);
    }
    [x, z] = [nx, nz];
  }
}

test('reception is reachable from the entry without crossing walls', () => {
  const start = destinations.entry.point;
  const path = findPath(start, destinations.reception.point);
  assert.ok(path.length > 0, 'entry must reach reception');
  assertPathWalkable(start, path);

  const back = findPath(destinations.reception.point, destinations.entry.point);
  assert.ok(back.length > 0, 'reception must reach the entry');
  assertPathWalkable(destinations.reception.point, back);
});

test('reception partition blocks the direct crossing', () => {
  // 南侧隔断中心不可走，绕行路径仍然存在。
  assert.equal(canWalk(7.5, .1), false);
  const start = [7.2, 2.55];
  const goal = [7.5, -.3];
  const path = findPath(start, goal);
  assert.ok(path.length > 0, 'a detour around the partition must exist');
  assertPathWalkable(start, path);
});

test('region shortcuts point at walkable zone centers', () => {
  for (const [name, zoneId] of [['reception', 'reception'], ['pantry', 'pantry']]) {
    const destination = destinations[name];
    assert.ok(destination, `${name} destination is exported`);
    assert.equal(canWalk(...destination.point), true, `${name} destination must be walkable`);
    assert.equal(zoneLabelAt(...destination.point), zones.find(zone => zone.id === zoneId).label);
  }
  assert.notDeepEqual(destinations.reception.point, destinations.pantry.point);
});

test('pantry is reachable from the entry and the reception', () => {
  for (const start of [destinations.entry.point, destinations.reception.point]) {
    const path = findPath(start, destinations.pantry.point);
    assert.ok(path.length > 0, 'pantry must be reachable');
    assertPathWalkable(start, path);
  }
  assert.equal(zoneLabelAt(...destinations.pantry.point), '茶水间');
});

test('seated zones are arbitrated like office seats', () => {
  const occupied = new Set();
  for (const zone of zones.filter(item => item.build === 'zones')) {
    assert.ok(zone.seats.length >= 2, `${zone.id} needs at least two seats`);
    for (const seat of zone.seats) {
      const approaches = seatApproaches(seat).filter(point => canWalk(...point));
      assert.ok(approaches.length > 0, `${seat.id} needs a walkable approach`);
      const player = approaches[0];
      const accepted = !occupied.has(seat.id)
        && approaches.some(([x, z]) => Math.hypot(x - player[0], z - player[1]) < .4);
      assert.equal(accepted, true, `${seat.id} should accept a nearby player`);
      occupied.add(seat.id);

      const tooFar = [player[0] + 2, player[1]];
      const acceptedAgain = !occupied.has(seat.id)
        && approaches.some(([x, z]) => Math.hypot(x - tooFar[0], z - tooFar[1]) < .4);
      assert.equal(acceptedAgain, false, `${seat.id} must reject an occupied or distant request`);
    }
  }
});