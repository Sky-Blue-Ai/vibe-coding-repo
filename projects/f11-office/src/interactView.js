// 客户端互动状态的视觉映射：纯逻辑，不依赖 three / DOM。
// main.js 传入真实的 lighting / features；单测传入记录调用的假对象。
//
// 状态表按 objectId 保存（与配置 zones[].interactables 一致）；视觉映射只
// 关心有专门动画的物件（灯 / 投影幕）。stateVisuals 是状态物件动画的**唯一
// 注册点**：新增 state 物件需要动画时，只在下面的 stateVisuals 里按 objectId
// 登记即可；未登记的状态物件仍然会被正确保存与同步，只是没有额外视觉，也不会
// 抛错。
//
// 关键约定：
// - setLights / setLowered 必须是幂等 setter；相同状态重复设置不会重复播放动画；
// - 场景重建后调用 syncSceneInteractState 无条件对齐，因为新场景没有旧视觉，
//   靠 toggle 推断新旧状态会在单机切走再切回时丢失状态；
// - 在线时 pulse 不在本地乐观播放，等服务端广播（广播也发给发起者），
//   这样被拒绝时不会留下只有自己看得见的 ghost 动画。

import { interactObjectsFor } from './interact.js';

// objectId → 视觉 setter。immediate 只用于场景重建后的无条件对齐。
const stateVisuals = {
  lights(on, { lighting, features }) {
    lighting?.setInterior(on);
    features?.setLights?.(on);
  },
  screen(lowered, { features, immediate }) {
    features?.setLowered?.(lowered, immediate ? { immediate: true } : undefined);
  },
};

// 运行时应用状态表。返回新的 { objectId: boolean }；
// 状态没有变化时返回同一个 previous 对象，避免重复触发动画。
export function applyInteractState(previous, state, visuals = {}) {
  if (!state) return previous;
  let next = previous;
  for (const [objectId, value] of Object.entries(state)) {
    if (typeof value !== 'boolean' || !Object.hasOwn(previous, objectId)) continue;
    if (value === previous[objectId]) continue;
    if (next === previous) next = { ...previous };
    next[objectId] = value;
    stateVisuals[objectId]?.(value, visuals);
  }
  return next;
}

// 场景构建完成后无条件把视觉对齐到当前状态。immediate 让投影幕直接呈现在
// 目标位置，而不是从「升起」动画到「降下」。
export function syncSceneInteractState(state, visuals = {}) {
  if (!state) return;
  for (const [objectId, value] of Object.entries(state)) {
    if (typeof value === 'boolean') stateVisuals[objectId]?.(value, { ...visuals, immediate: true });
  }
}

// 调试投影：状态表 + 旧版 lightsOn / screenLowered 派生别名（deprecated）。
// 别名只在对应 state 键真的存在时输出：天台没有 state 物件，返回的就是空表
// `{}`，而不是凭空造出 lightsOn:true / screenLowered:false 两个看起来像
// 「实际状态」的字段。新代码请直接读 lights / screen；旧 headless 脚本迁移完
// 后删除本函数与调用点。
export function debugInteractState(state) {
  const debug = { ...(state ?? {}) };
  if (typeof debug.lights === 'boolean') debug.lightsOn = debug.lights;
  if (typeof debug.screen === 'boolean') debug.screenLowered = debug.screen;
  return debug;
}

// 点击后的本地立即表现。在线 pulse 只等服务端广播（发起者也会收到），
// 服务端拒绝时本地不会播放动画；在线 state 仍然乐观应用，拒绝时回滚。
export function localInteractResponse(objectId, { online = false, sceneId = 'office' } = {}) {
  const kind = interactObjectsFor(sceneId)[objectId]?.kind;
  if (!kind) return { playPulse: false, applyState: false };
  return {
    playPulse: !online && kind === 'pulse',
    applyState: kind === 'state',
  };
}