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
// radius / initial 若在配置里显式给出就保留，分别供距离校验与状态初始化使用。
function interactObjectOf(item) {
  const object = {
    label: item.label,
    center: item.center,
    kind: item.kind,
    actions: item.actions,
  };
  if (item.radius !== undefined) object.radius = item.radius;
  if (item.initial !== undefined) object.initial = item.initial;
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

// 每个场景的持久状态表：objectId → boolean。只有 kind=state 的物件有状态；
// 初始值来自配置 interactables[].initial，未声明时默认 false。灯在场景 JSON
// 里显式 initial: true，投影幕为 false（升起），与服务端房间初始化一致。
export function defaultInteractStateFor(sceneId = 'office') {
  return Object.fromEntries(
    Object.entries(interactObjectsFor(sceneId))
      .filter(([, object]) => object.kind === 'state')
      .map(([objectId, object]) => [objectId, object.initial === true]),
  );
}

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

// 泛化 toggle：状态表里已有的物件才翻转，未知 / 一次性物件原样返回。
// 调用方（服务端 / 客户端）都先通过 validateInteract 确认物件与动作。
export function nextInteractState(state, objectId) {
  if (!state || typeof objectId !== 'string') return state;
  if (!Object.hasOwn(state, objectId) || typeof state[objectId] !== 'boolean') return state;
  return { ...state, [objectId]: !state[objectId] };
}

// 只合并当前场景配置声明过的 state 物件；服务端广播里多出来的键一律忽略，
// 防止旧客户端 / 伪造消息把未知物件写进本地状态表。
//
// 兼容性约定：新增 state 物件必须同时升级两端——配置（interactables[] 的
// kind=state / initial）与代码（客户端视觉注册、服务端交互逻辑）。旧客户端的
// defaultInteractStateFor 里没有这个键，会静默忽略它（不报错、不写入）；
// 因此不能指望只发布其中一端就能让新物件在所有客户端生效。
export function mergeInteractState(previous, state, sceneId = 'office') {
  if (!state || typeof state !== 'object') return previous;
  const known = defaultInteractStateFor(sceneId);
  let next = previous;
  for (const objectId of Object.keys(known)) {
    const value = state[objectId];
    if (typeof value !== 'boolean' || value === previous[objectId]) continue;
    if (next === previous) next = { ...previous };
    next[objectId] = value;
  }
  return next;
}

// 两张状态表是否相同；联机 schema 每帧都会推送，用它避免重复触发界面。
export function sameInteractState(a, b) {
  if (a === b) return true;
  if (!a || !b) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every(key => a[key] === b[key]);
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