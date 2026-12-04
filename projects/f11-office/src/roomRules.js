// 多场景房间的纯逻辑：出生点、座位仲裁、场景校验。
// 不依赖 Colyseus / three / DOM，服务端与单元测试共用同一份规则，
// 避免「服务端一套、测试/客户端另一套」。

import { defaultInteractState } from './interact.js';
import {
  isSceneId, sceneOrder, scenes, seatApproaches, seatsIn,
} from './layout.js';
import { sceneNavigations } from './navigation.js';

// 每行 6 个出生候选，与办公室原有公式保持一致；前 24 个就是旧的办公室出生点。
export const spawnColumns = 6;

export function seatsInScene(sceneId) {
  const scene = scenes[sceneId];
  return scene ? seatsIn(scene.zones) : new Map();
}

// 座位占用表按 sceneId + seatId 建键：即使两个场景出现同名座位也不会串。
export function seatKey(sceneId, seatId) {
  return `${sceneId}:${seatId}`;
}

export function sceneStateDefaults() {
  return { ...defaultInteractState };
}

export function canWalkInScene(sceneId, x, z) {
  const nav = sceneNavigations[sceneId];
  return Boolean(nav) && Number.isFinite(x) && Number.isFinite(z) && nav.canWalk(x, z);
}

// 24 个起始候选：与旧版 onJoin 完全一致（scene.spawn = 办公室走廊入口），
// 因此办公室的出生行为不变。
export function spawnCandidates(sceneId, count = 24) {
  const scene = scenes[sceneId];
  if (!scene) return [];
  const [x, z] = scene.spawn;
  return Array.from({ length: count }, (_, index) => [
    x - index % spawnColumns * .72,
    z + Math.floor(index / spawnColumns) * .55,
  ]);
}

// 基础候选被家具/墙体挡住时（天台更常见）补充的备用点。
export function spawnFallbacks(sceneId) {
  const scene = scenes[sceneId];
  if (!scene) return [];
  const [x, z] = scene.spawn;
  const points = [];
  for (const dz of [-.55, 1.1, -1.1, 1.65, -1.65, 2.2, -2.2, 2.75, -2.75, 3.3, -3.3]) {
    for (let column = 0; column < spawnColumns; column++) {
      points.push([x - column * .72, z + dz]);
    }
  }
  return points;
}

// 为指定场景挑一个出生点：可走、且与同场景其他玩家至少 .54m。
// players 是玩家值数组（每项至少含 sceneId / x / z）。
export function spawnFor(sceneId, players = []) {
  const scene = scenes[sceneId];
  if (!scene) return null;
  const sameScene = players.filter(player => player && (player.sceneId ?? 'office') === sceneId);
  const taken = ([x, z]) => sameScene.every(player =>
    Math.hypot(player.x - x, player.z - z) >= .54);
  const candidates = [...spawnCandidates(sceneId), ...spawnFallbacks(sceneId)];
  return candidates.find(([x, z]) => canWalkInScene(sceneId, x, z) && taken([x, z]))
    ?? scene.spawn;
}

// 座位仲裁：座位必须属于玩家所在场景，且玩家在某个可走的 approach 点 0.4m 内。
// occupied 可以是 Set 或 Map，键为 seatKey(sceneId, seatId)。
export function seatRequest({ sceneId, seatId, player, occupied }) {
  const scene = scenes[sceneId];
  const seat = scene ? seatsInScene(sceneId).get(seatId) : null;
  if (!seat) return { ok: false, reason: 'unknown-seat' };
  if (!player) return { ok: false, reason: 'unknown-player' };
  if (player.seatId) return { ok: false, reason: 'already-seated' };
  const key = seatKey(sceneId, seat.id);
  if (occupied?.has(key)) return { ok: false, reason: 'occupied' };
  const nav = sceneNavigations[sceneId];
  const approach = seatApproaches(seat)
    .filter(([x, z]) => nav.canWalk(x, z))
    .find(([x, z]) => Math.hypot(x - player.x, z - player.z) < .4);
  if (!approach) return { ok: false, reason: 'too-far' };
  return { ok: true, seat, key, approach };
}

// 场景切换校验（不含出生点/座位副作用，便于单测）。
export function sceneSwitchCheck({
  targetSceneId, currentSceneId, lastSwitchedAt, now = Date.now(), cooldownMs = 800,
}) {
  if (!isSceneId(targetSceneId)) return { ok: false, reason: 'unknown-scene' };
  if (targetSceneId === currentSceneId) return { ok: false, reason: 'same-scene' };
  if (lastSwitchedAt !== undefined && lastSwitchedAt !== null && now - lastSwitchedAt < cooldownMs) {
    return { ok: false, reason: 'too-frequent' };
  }
  return { ok: true, sceneId: targetSceneId };
}

export { isSceneId, sceneOrder, scenes };