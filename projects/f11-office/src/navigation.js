import { floorBounds, inside, zones } from './layout.js';

const radius = .24;
const cell = .25;
const wallMargin = radius + .13;

function edgesOf(polygon) {
  return polygon.map((start, index) => [start, polygon[(index + 1) % polygon.length]]);
}

// 所有区域在模块加载时汇总成一份不可变碰撞数据，新增区域只需改 layout.js。
const bounds = floorBounds(.5);
const originX = Math.floor(bounds.minX / cell) * cell;
const originZ = Math.floor(bounds.minZ / cell) * cell;
const gridWidth = Math.ceil((bounds.maxX - originX) / cell) + 1;
const gridHeight = Math.ceil((bounds.maxZ - originZ) / cell) + 1;

const zoneDefs = zones.map(zone => ({
  floor: zone.floor,
  interior: zone.boundary === 'interior',
  edges: edgesOf(zone.floor),
}));
const walls = zones.flatMap(zone => zone.walls ?? []);
const obstacles = zones.flatMap(zone => zone.obstacles ?? []);

function distanceToSegment(x, z, [[ax, az], [bx, bz]]) {
  const dx = bx - ax, dz = bz - az;
  const fraction = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz)));
  return Math.hypot(x - ax - dx * fraction, z - az - dz * fraction);
}

export function canWalk(x, z) {
  const point = [x, z];
  let insideAny = false;
  for (const zone of zoneDefs) {
    if (!inside(point, zone.floor)) continue;
    insideAny = true;
    if (zone.interior) continue;
    if (!zone.edges.every(edge => distanceToSegment(x, z, edge) >= radius)) return false;
  }
  if (!insideAny) return false;
  return walls.every(wall => distanceToSegment(x, z, wall) >= wallMargin)
    && obstacles.every(obstacle => {
      const dx = Math.max(0, Math.abs(x - obstacle.x) - obstacle.width / 2);
      const dz = Math.max(0, Math.abs(z - obstacle.z) - obstacle.depth / 2);
      return Math.hypot(dx, dz) >= radius;
    });
}

function pointAt(index) {
  return [originX + (index % gridWidth) * cell, originZ + Math.floor(index / gridWidth) * cell];
}

const walkable = Uint8Array.from({ length: gridWidth * gridHeight }, (_, i) => Number(canWalk(...pointAt(i))));

function clearLine([ax, az], [bx, bz]) {
  const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / .075));
  for (let i = 0; i <= steps; i++) {
    if (!canWalk(ax + (bx - ax) * i / steps, az + (bz - az) * i / steps)) return false;
  }
  return true;
}

function nearestCell(point) {
  let nearest = -1, distance = Infinity;
  walkable.forEach((available, index) => {
    if (!available) return;
    const candidate = pointAt(index);
    const length = Math.hypot(point[0] - candidate[0], point[1] - candidate[1]);
    if (length < distance && clearLine(point, candidate)) {
      nearest = index;
      distance = length;
    }
  });
  return nearest;
}

export function findPath(start, goal) {
  if (!canWalk(...goal)) return [];
  if (clearLine(start, goal)) return [goal];
  const first = nearestCell(start), last = nearestCell(goal);
  if (first < 0 || last < 0) return [];

  const previous = new Int32Array(walkable.length).fill(-1);
  const queue = [first];
  previous[first] = first;
  for (let head = 0; head < queue.length && previous[last] === -1; head++) {
    const index = queue[head];
    const x = index % gridWidth;
    const neighbors = [index - gridWidth, index + gridWidth];
    if (x > 0) neighbors.push(index - 1);
    if (x < gridWidth - 1) neighbors.push(index + 1);
    for (const neighbor of neighbors) {
      if (!walkable[neighbor] || previous[neighbor] !== -1 || !clearLine(pointAt(index), pointAt(neighbor))) continue;
      previous[neighbor] = index;
      queue.push(neighbor);
    }
  }
  if (previous[last] === -1) return [];

  const route = [goal];
  for (let index = last; index !== first; index = previous[index]) route.push(pointAt(index));
  route.push(pointAt(first), start);
  route.reverse();

  const waypoints = [];
  for (let i = 0; i < route.length - 1;) {
    let next = route.length - 1;
    while (next > i + 1 && !clearLine(route[i], route[next])) next--;
    waypoints.push(route[next]);
    i = next;
  }
  return waypoints;
}

export const grid = { originX, originZ, cell, width: gridWidth, height: gridHeight };