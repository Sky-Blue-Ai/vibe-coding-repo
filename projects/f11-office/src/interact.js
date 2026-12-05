// 互动物件的白名单、中心点与同步校验。
// 纯数据 / 纯函数，不依赖 three 或 DOM，客户端与服务端共用：
// 客户端用它做本地距离判断，服务端用同一份中心点校验，
// 避免两边各写一套 2m 边界后出现「本地能点、服务端拒绝」。
//
// 互动物件本身已经外置到 config/scenes/*.json 的 zones[].interactables；
// 这里只把它按场景整理成运行时查询表，并保留校验 / 限流等纯函数。

import { sceneOrder, scenes } from './layout.js';

export const interactionRadius = 2.0;
// 每客户端滑动窗口限流：1 秒内最多 4 次互动。
export const interactionRate = { max: 4, windowMs: 1000 };

// 把 v1 的 interactable 适配成运行时对象。center / kind / actions 与旧常量同形；
// radius 若在配置里显式给出就保留，供 validateInteract 使用。
function interactObjectOf(item) {
  const object = {
    label: item.label,
    center: item.center,
    kind: item.kind,
    actions: item.actions,
  };
  if (item.radius !== undefined) object.radius = item.radius;
  return object;
}

// 互动按场景分组：坐标、距离、动作都只对玩家当前场景生效。
// 天台目前没有可互动物件，保留空表，避免误用办公室坐标操作天台。
// C4：2F 只有一盏灯开关（电梯是客户端场景切换入口，不走 interact 协议）。
export const interactObjectsByScene = Object.fromEntries(
  sceneOrder.map(sceneId => [
    sceneId,
    Object.fromEntries(
      (scenes[sceneId]?.zones ?? [])
        .flatMap(zone => zone.interactables ?? [])
        .map(item => [item.id, interactObjectOf(item)]),
    ),
  ]),
);

// 兼容旧接口：办公室互动白名单与顺序由配置派生。
export const interactObjects = interactObjectsByScene.office ?? {};
export const interactObjectOrder = Object.keys(interactObjects);

export function interactObjectsFor(sceneId = 'office') {
  return interactObjectsByScene[sceneId] ?? {};
}

// 灯默认打开、投影幕默认升起，与服务端房间的初始状态一致。
export const defaultInteractState = Object.freeze({ lightsOn: true, screenLowered: false });

export function interactAction(objectId, sceneId = 'office') {
  return interactObjectsFor(sceneId)[objectId]?.actions[0] ?? '';
}

// 单个物件的交互半径：配置里的 radius 优先，缺省沿用全局 2 米。
// 客户端 aim() 与服务端 validateInteract() 必须共用这一条规则，
// 否则会出现「本地能点、服务端 too-far」或反过来漏判。
export function interactRadiusOf(object, fallback = interactionRadius) {
  return Number.isFinite(object?.radius) ? object.radius : fallback;
}

// 以配置 center 为圆心判断是否在交互半径内（含边界）。
export function withinInteractRange(object, x, z, fallback = interactionRadius) {
  if (!object?.center) return false;
  const [centerX, centerZ] = object.center;
  return Math.hypot(x - centerX, z - centerZ) <= interactRadiusOf(object, fallback);
}

// 服务端校验：场景白名单 → 物件白名单 → 动作 → 坐标 → 距离。
// 返回 { ok, object } 或 { ok: false, reason }；reason 只用于调试与拒绝提示。
export function validateInteract({ sceneId = 'office', objectId, action, x, z, radius = interactionRadius } = {}) {
  const objects = interactObjectsFor(sceneId);
  if (typeof objectId !== 'string' || !Object.hasOwn(objects, objectId)) {
    return { ok: false, reason: 'unknown-object' };
  }
  const object = objects[objectId];
  if (!object.actions.includes(action)) return { ok: false, reason: 'invalid-action' };
  if (!Number.isFinite(x) || !Number.isFinite(z)) return { ok: false, reason: 'invalid-pose' };
  // 配置可覆盖单物件半径；缺省沿用调用方半径（当前实现 2 米）。
  if (!withinInteractRange(object, x, z, radius)) return { ok: false, reason: 'too-far' };
  return { ok: true, object };
}

// 只有灯与投影幕有持久状态；咖啡机 / 饮水机是一次性事件。
export function nextInteractState(state, objectId) {
  if (objectId === 'lights') return { ...state, lightsOn: !state.lightsOn };
  if (objectId === 'screen') return { ...state, screenLowered: !state.screenLowered };
  return state;
}

// 滑动窗口限流器；now 可注入，便于单元测试。
export function createInteractRateLimiter({ max = interactionRate.max, windowMs = interactionRate.windowMs } = {}) {
  const hits = new Map();
  return {
    allow(id, now = Date.now()) {
      const recent = (hits.get(id) ?? []).filter(time => now - time < windowMs);
      if (recent.length >= max) {
        hits.set(id, recent);
        return false;
      }
      recent.push(now);
      hits.set(id, recent);
      return true;
    },
    reset(id) {
      hits.delete(id);
    },
  };
}