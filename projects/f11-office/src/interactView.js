// 客户端互动状态的视觉映射：纯逻辑，不依赖 three / DOM。
// main.js 传入真实的 lighting / features；单测传入记录调用的假对象。
//
// 关键约定：
// - setLights / setLowered 必须是幂等 setter；相同状态重复设置不会重复播放动画；
// - 场景重建后调用 syncSceneInteractState 无条件对齐，因为新场景没有旧视觉，
//   靠 toggle 推断新旧状态会在单机切走再切回时丢失状态；
// - 在线时 pulse 不在本地乐观播放，等服务端广播（广播也发给发起者），
//   这样被拒绝时不会留下只有自己看得见的 ghost 动画。

import { interactObjects } from './interact.js';

// 运行时应用灯 / 投影幕状态。返回新的 { lightsOn, screenLowered }；
// 状态没有变化时返回同一个 previous 对象，避免重复触发动画。
export function applyInteractState(previous, state, { lighting, features } = {}) {
  if (!state) return previous;
  const lightsOn = typeof state.lightsOn === 'boolean' ? state.lightsOn : previous.lightsOn;
  const screenLowered = typeof state.screenLowered === 'boolean' ? state.screenLowered : previous.screenLowered;
  if (lightsOn === previous.lightsOn && screenLowered === previous.screenLowered) return previous;

  if (lightsOn !== previous.lightsOn) {
    lighting?.setInterior(lightsOn);
    features?.setLights?.(lightsOn);
  }
  if (screenLowered !== previous.screenLowered) {
    // 服务端广播 / 客户端点击都用阻尼动画；setter 幂等，回显不会重复触发。
    features?.setLowered?.(screenLowered);
  }
  return { lightsOn, screenLowered };
}

// 场景构建完成后无条件把视觉对齐到当前状态。immediate 让投影幕直接呈现在
// 目标位置，而不是从「升起」动画到「降下」。
export function syncSceneInteractState(state, { lighting, features } = {}) {
  lighting?.setInterior(state.lightsOn);
  features?.setLights?.(state.lightsOn);
  features?.setLowered?.(state.screenLowered, { immediate: true });
}

// 点击后的本地立即表现。在线 pulse 只等服务端广播（发起者也会收到），
// 服务端拒绝时本地不会播放动画；在线 state 仍然乐观应用，拒绝时回滚。
export function localInteractResponse(objectId, { online = false } = {}) {
  const kind = interactObjects[objectId]?.kind;
  if (!kind) return { playPulse: false, applyState: false };
  return {
    playPulse: !online && kind === 'pulse',
    applyState: kind === 'state',
  };
}