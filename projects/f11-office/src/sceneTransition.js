// 在线场景切换的客户端策略（纯函数，node:test 可直接覆盖）。
//
// 在线切换是异步的：点击场景按钮后到服务端 ack 之间（通常 100–200ms），
// 本地仍停留在旧场景，但服务端马上会用新场景快照覆盖位置 / 场景 / 互动状态。
// 这段时间必须冻结所有会改变本地状态的入口，否则会出现
// 「点灯闪一下又被校正」「在旧场景走了两步又被拉回出生点」。

export function localInputBlocked({ switching = false } = {}) {
  return Boolean(switching);
}

// 场景按钮点击意图：
// - busy：切换中，忽略重复点击；
// - none：已在目标场景 / 非法目标；
// - local：离线，保持原有的本地秒切；
// - online：联机，交给服务端 switch-scene 并等待 ack。
export function sceneSwitchIntent({
  online = false, currentSceneId, targetSceneId, switching = false,
} = {}) {
  if (switching) return 'busy';
  if (!targetSceneId || targetSceneId === currentSceneId) return 'none';
  return online ? 'online' : 'local';
}