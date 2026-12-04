import { boundsOf, inside, sceneOrder, scenes } from './layout.js';

const radius = .24;
const cell = .25;
const wallMargin = radius + .13;

function edgesOf(polygon) {
  return polygon.map((start, index) => [start, polygon[(index + 1) % polygon.length]]);
}

// 为一个场景构建独立、不可变的碰撞与寻路网格。办公室和天台各自一套，
// 切换场景时直接换用对应实例，不会互相污染。
export function createNavigation(zoneList) {
  const bounds = boundsOf(zoneList, .5);
  const originX = Math.floor(bounds.minX / cell) * cell;
  const originZ = Math.floor(bounds.minZ / cell) * cell;
  const gridWidth = Math.ceil((bounds.maxX - originX) / cell) + 1;
  const gridHeight = Math.ceil((bounds.maxZ - originZ) / cell) + 1;

  const zoneDefs = zoneList.map(zone => ({
    floor: zone.floor,
    interior: zone.boundary === 'interior',
    edges: edgesOf(zone.floor),
  }));
  const walls = zoneList.flatMap(zone => zone.walls ?? []);
  const obstacles = zoneList.flatMap(zone => zone.obstacles ?? []);

  function distanceToSegment(x, z, [[ax, az], [bx, bz]]) {
    const dx = bx - ax, dz = bz - az;
    const fraction = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz)));
    return Math.hypot(x - ax - dx * fraction, z - az - dz * fraction);
  }

  function canWalk(x, z) {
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

  function findPath(start, goal) {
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

  return {
    canWalk,
    findPath,
    clearLine,
    grid: { originX, originZ, cell, width: gridWidth, height: gridHeight },
  };
}

// 按 sceneOrder 为每个场景构建独立导航；新增场景只需登记 sceneOrder + scenes，
// 不需要在这里再手写一行（C4 楼层/电梯的扩展点）。
export const sceneNavigations = Object.fromEntries(
  sceneOrder.map(id => [id, createNavigation(scenes[id].zones)]),
);

// 默认导出保持办公室行为：server/office-room.js 与既有测试继续使用。

export const canWalk = sceneNavigations.office.canWalk;
export const findPath = sceneNavigations.office.findPath;
export const grid = sceneNavigations.office.grid;