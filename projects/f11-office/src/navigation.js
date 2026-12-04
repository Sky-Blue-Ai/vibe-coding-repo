import { bench, conference, deskSeats, desks, floor, inside, meetingSeats, meetingWalls, planters } from './layout.js';

const radius = .24;
const cell = .25;
const gridWidth = 85, gridHeight = 50;
const originX = -10.5, originZ = -6.25;
const obstacles = [
  bench, conference,
  ...desks.map(({ x, z }) => ({ x, z, width: 1.72, depth: .76 })),
  ...[...meetingSeats, ...deskSeats].map(({ x, z }) => ({ x, z, width: .55, depth: .55 })),
  ...planters.map(([x, z]) => ({ x, z, width: .64, depth: .64 })),
];

function distanceToSegment(x, z, [[ax, az], [bx, bz]]) {
  const dx = bx - ax, dz = bz - az;
  const fraction = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz)));
  return Math.hypot(x - ax - dx * fraction, z - az - dz * fraction);
}

const edges = floor.map((start, i) => [start, floor[(i + 1) % floor.length]]);

export function canWalk(x, z) {
  return inside([x, z], floor)
    && edges.every(edge => distanceToSegment(x, z, edge) >= radius)
    && meetingWalls.every(wall => distanceToSegment(x, z, wall) >= radius + .13)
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
