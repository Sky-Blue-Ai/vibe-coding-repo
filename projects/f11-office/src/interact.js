// 互动物件的白名单、中心点与同步校验。
// 纯数据 / 纯函数，不依赖 three 或 DOM，客户端与服务端共用：
// 客户端用它做本地距离判断，服务端用同一份中心点校验，
// 避免两边各写一套 2m 边界后出现「本地能点、服务端拒绝」。

export const interactionRadius = 2.0;
// 每客户端滑动窗口限流：1 秒内最多 4 次互动。
export const interactionRate = { max: 4, windowMs: 1000 };

// center 是物件在办公室平面上的中心（x, z），与 office.js 里各组的位置一致。
// kind = 'state' 的物件有持久状态，加入房间时要同步；'pulse' 只广播一次性动画。
export const interactObjects = {
  coffee: { label: '咖啡机', center: [3.9, 5.58], kind: 'pulse', actions: ['start'] },
  water: { label: '饮水机', center: [-2.7, 5.6], kind: 'pulse', actions: ['start'] },
  lights: { label: '灯开关', center: [4.5, 5.79], kind: 'state', actions: ['toggle'] },
  screen: { label: '投影幕', center: [-2.23, -2.95], kind: 'state', actions: ['toggle'] },
};
export const interactObjectOrder = Object.keys(interactObjects);

// 互动按场景分组：坐标、距离、动作都只对玩家当前场景生效。
// 天台目前没有可互动物件，保留空表，避免误用办公室坐标操作天台。
// C4：2F 只有一盏灯开关（电梯是客户端场景切换入口，不走 interact 协议）。
export const interactObjectsByScene = {
  office: interactObjects,
  'office-2f': {
    lights: { label: '2F 灯开关', center: [-2.66, -1.4], kind: 'state', actions: ['toggle'] },
  },
  rooftop: {},
};

export function interactObjectsFor(sceneId = 'office') {
  return interactObjectsByScene[sceneId] ?? {};
}

// 灯默认打开、投影幕默认升起，与服务端房间的初始状态一致。
export const defaultInteractState = Object.freeze({ lightsOn: true, screenLowered: false });

export function interactAction(objectId, sceneId = 'office') {
  return interactObjectsFor(sceneId)[objectId]?.actions[0] ?? '';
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
  const [centerX, centerZ] = object.center;
  if (Math.hypot(x - centerX, z - centerZ) > radius) return { ok: false, reason: 'too-far' };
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