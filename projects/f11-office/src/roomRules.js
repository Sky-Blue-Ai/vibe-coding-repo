// 多场景房间的纯逻辑：出生点、座位仲裁、场景校验。
// 不依赖 Colyseus / three / DOM，服务端与单元测试共用同一份规则，
// 避免「服务端一套、测试/客户端另一套」。

import { defaultInteractStateFor } from './interact.js';
import {
  isSceneId, sceneOrder, scenes, seatApproaches, seatsIn,
} from './layout.js';
import { sceneNavigations } from './navigation.js';
import { cleanVisitorName, visitorNameLimit } from './visitor.js';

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

// 每个场景一份状态表；服务端 onCreate 与客户端本地缓存共用同一份规则。
export function sceneStateDefaults(sceneId = 'office') {
  return defaultInteractStateFor(sceneId);
}

export function canWalkInScene(sceneId, x, z) {
  const nav = sceneNavigations[sceneId];
  return Boolean(nav) && Number.isFinite(x) && Number.isFinite(z) && nav.canWalk(x, z);
}

// 宿主改名与 join 共用姓名清洗规则，但语义不同：join 会截断超长姓名，
// set-name 是命令，必须明确拒绝空名 / 超长名，而不是悄悄截断或回落。
export function nameChangeCheck(value) {
  const name = cleanVisitorName(value);
  if (!name || Array.from(name).length > visitorNameLimit) {
    return { ok: false, reason: 'invalid-name' };
  }
  return { ok: true, name };
}

// 传送准入。allowTeleport 是安全边界：联机默认关闭，只有服务端以
// ALLOW_TELEPORT=1 启动时 onCreate 才置为 true；客户端的 window 标志
// 只用于提前给出同样明确的 not-authorized，不能替代服务端校验。
// 场景必须先合法，再判断坐标可走，错误码与 SDK 文档保持一致。
export function teleportCheck({ allowTeleport, sceneId, x, z }) {
  if (!allowTeleport) return { ok: false, reason: 'not-authorized' };
  if (!isSceneId(sceneId)) return { ok: false, reason: 'bad-scene' };
  if (!Number.isFinite(x) || !Number.isFinite(z) || !canWalkInScene(sceneId, x, z)) {
    return { ok: false, reason: 'not-walkable' };
  }
  return { ok: true, sceneId, x, z };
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

// 某个点是否已被同场景玩家占用（默认要求至少 .54m 间距）。
export function occupiedInScene(sceneId, players = [], [x, z], minDistance = .54) {
  return players.some(player => player
    && (player.sceneId ?? 'office') === sceneId
    && Math.hypot(player.x - x, player.z - z) < minDistance);
}

// 为指定场景挑一个出生点：可走、且与同场景其他玩家至少 .54m。
// players 是玩家值数组（每项至少含 sceneId / x / z）。
// 候选耗尽时返回 null，由调用方决定拒绝 join / 拒绝切换；不要回退到
// scene.spawn——它可能不可走，也可能已被别人占用。
export function spawnFor(sceneId, players = []) {
  const scene = scenes[sceneId];
  if (!scene) return null;
  const candidates = [...spawnCandidates(sceneId), ...spawnFallbacks(sceneId)];
  return candidates.find(([x, z]) => canWalkInScene(sceneId, x, z)
    && !occupiedInScene(sceneId, players, [x, z])) ?? null;
}

// join / switch-scene 共用的出生点解析：明确返回可用点或失败原因。
// 这里补一道 canWalk + 占用断言，防止以后 spawnFor 的候选策略变化时
// 把不可走或重叠的点直接写进房间状态。
export function resolveSpawnFor(sceneId, players = [], reason = 'scene-unavailable') {
  const spawn = spawnFor(sceneId, players);
  if (!spawn || !canWalkInScene(sceneId, ...spawn)
    || occupiedInScene(sceneId, players, spawn)) {
    return { ok: false, reason };
  }
  return { ok: true, spawn };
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

// 场景切换准入（不含出生点/座位副作用，便于单测）。
// unknown / same 是廉价拒绝，不占冷却；其余有效目标无论后续 spawn 成功与否，
// 都会返回 attemptAt，调用方必须先记账再执行 spawnFor：scene-unwalkable
// 失败同样计入冷却，避免被反复触发时每次都跑一遍候选扫描。
export function sceneSwitchCheck({
  targetSceneId, currentSceneId, lastAttemptAt, lastSwitchedAt,
  now = Date.now(), cooldownMs = 800,
}) {
  if (!isSceneId(targetSceneId)) return { ok: false, reason: 'unknown-scene' };
  if (targetSceneId === currentSceneId) return { ok: false, reason: 'same-scene' };
  // lastSwitchedAt 是旧调用名，保留兼容；新代码用 lastAttemptAt。
  const last = lastAttemptAt ?? lastSwitchedAt;
  if (last !== undefined && last !== null && now - last < cooldownMs) {
    return { ok: false, reason: 'too-frequent' };
  }
  return { ok: true, sceneId: targetSceneId, attemptAt: now };
}

export { isSceneId, sceneOrder, scenes };