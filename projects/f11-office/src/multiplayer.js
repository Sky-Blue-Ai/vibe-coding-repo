import { Client } from '@colyseus/sdk';
import { configHash, isSceneId, scenePlayers } from './layout.js';

// 联机服务地址只认 window.F11_OFFICE_SERVER（部署方在页面加载前设置），否则用同源。
// 不读取 URL 参数：?server= 会把访客昵称 POST 到任意地址，是可被分享链接利用的攻击面。
// 静态托管（如 GitHub Pages）没有 Node 后端，需指向单独部署的 Colyseus 服务，
// 例如 https://office.example.com 或 ws://localhost:3000。
const ALLOWED_PROTOCOLS = ['http:', 'https:', 'ws:', 'wss:'];
const RETRY_BASE = 1500;
const RETRY_LIMIT = 30000;
// 同源（静态托管）连不上时最多试 4 次就停下，避免每个访客持续打 Pages。
const MAX_IMPLICIT_ATTEMPTS = 4;

// 将用户配置的地址规范化。无协议的地址补 https://；只接受
// http/https/ws/wss；任何非法值都回退同源，并返回提示文案。
export function resolveOfficeServer(value, sameOrigin) {
  const configured = (value ?? '').trim();
  if (!configured) {
    return {
      url: sameOrigin,
      explicit: false,
      notice: value !== undefined && value !== null ? '联机服务地址为空，已回退同源' : '',
    };
  }
  const candidate = /^[a-z][a-z0-9+.-]*:\/\//i.test(configured) ? configured : `https://${configured}`;
  let url;
  try {
    url = new URL(candidate);
  } catch {
    return { url: sameOrigin, explicit: false, notice: '联机服务地址无效，已回退同源' };
  }
  if (!ALLOWED_PROTOCOLS.includes(url.protocol)) {
    return { url: sameOrigin, explicit: false, notice: '联机服务只支持 http/https/ws/wss，已回退同源' };
  }
  return { url: url.href.replace(/\/+$/, ''), explicit: true, notice: '' };
}

export function officeServer() {
  return resolveOfficeServer(window.F11_OFFICE_SERVER, window.location.origin);
}

export function connectOffice(name, {
  sceneId: initialScene = 'office',
  onStatus, onJoin, onPeers, onSeatResult, onInteract, onInteractState, onInteractResult,
  onSceneChange, onSceneError,
}) {
  const server = officeServer();
  let client = null;
  try {
    client = new Client(server.url);
  } catch (error) {
    // 地址非法时 join 也不应该抛到 main.js 的 submit 回调，3D 场景必须照常启动。
    console.warn('multiplayer: 无法创建联机客户端', error);
    onStatus('单人模式 · 联机服务地址不可用');
  }
  if (server.notice) console.warn('multiplayer:', server.notice);

  // activeScene 是「客户端已确认」的场景；切换中仍保持旧值，直到服务端 ack。
  // 这样 schema 先于 scene-changed 到达时，peers / 互动状态不会被提前切走。
  let activeScene = isSceneId(initialScene) ? initialScene : 'office';
  let pendingScene = null;
  // scene-changed 可能先于 schema patch 到达：ack 后等待 schema 追上目标场景，
  // 期间不要因为「旧 sceneId 还在」而把客户端切回去。
  let sceneAckPending = null;
  let room = null, online = false, lastPose = null, lastSent = -Infinity;
  let attempts = 0, retryTimer = null, connecting = false, stopped = false;
  // 配置 hash 不一致不可通过重试自愈：只提示一次并停止联机（单机仍可玩）。
  let configMismatch = false;
  // 每个场景单独记录已下发的互动状态，避免 15Hz 的 pose 同步反复触发界面。
  const lastInteractState = new Map();

  function retryDelay() {
    return Math.min(RETRY_BASE * 2 ** Math.max(0, attempts - 1), RETRY_LIMIT);
  }

  function scheduleRetry(delay) {
    if (stopped) return;
    retryTimer = setTimeout(() => { retryTimer = null; void connect(); }, delay);
  }

  function handleFailure(prefix) {
    attempts += 1;
    // 未显式配置服务地址：说明是静态托管，失败几次就进入稳定的单人模式。
    if (!server.explicit && attempts >= MAX_IMPLICIT_ATTEMPTS) {
      stopped = true;
      onStatus(`单人模式 · 联机服务不可用${server.notice ? ` · ${server.notice}` : ''}`);
      return;
    }
    onStatus(`${prefix} · ${Math.round(retryDelay() / 1000)} 秒后重试${server.notice ? ` · ${server.notice}` : ''}`);
    scheduleRetry(retryDelay());
  }

  async function connect() {
    if (!client || stopped || connecting) return;
    connecting = true;
    if (attempts === 0) onStatus(server.notice || '连接多人房间…');
    try {
      // 新 session 仍带当前本地场景；服务端据此决定出生点。断线重连不扩展身份保持。
      const joined = await client.join('office', {
        name, sceneId: activeScene, configHash,
      });
      connecting = false;
      if (stopped) {
        try { await joined.leave(); } catch { /* 已经断开 */ }
        return;
      }
      if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
      attempts = 0;
      room = joined;

      function sync(state) {
        // join ack（初始 state 快照）携带服务端配置 hash；与本地不同说明
        // 静态前端与房间服务不是同一份 config/scenes，必须明确报错。
        const serverHash = typeof state?.configHash === 'string' ? state.configHash : '';
        if (serverHash && serverHash !== configHash) {
          if (!configMismatch) {
            configMismatch = true;
            stopped = true;
            online = false;
            if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
            console.error('multiplayer: 客户端与服务端场景配置 hash 不一致', {
              client: configHash, server: serverHash,
            });
            onStatus(`配置版本不一致 · 客户端 ${configHash} / 服务端 ${serverHash}，请刷新页面`);
            joined.leave().catch(() => { /* 已经断开 */ });
          }
          return;
        }
        const me = state?.players?.get(joined.sessionId);
        if (!me || room !== joined) return;
        // 服务端把玩家放到了别的场景（例如非法 join 回落办公室）：采纳并重建。
        const serverScene = isSceneId(me.sceneId) ? me.sceneId : 'office';
        if (sceneAckPending) {
          // schema 已经追上 ack 的目标场景后结束等待；旧值期间不做反向采纳。
          if (serverScene === sceneAckPending) sceneAckPending = null;
        } else if (!pendingScene && serverScene !== activeScene) {
          activeScene = serverScene;
          onSceneChange?.({
            sessionId: joined.sessionId,
            sceneId: serverScene,
            ok: true,
            request: null,
            x: me.x,
            z: me.z,
            heading: me.heading,
          });
        }
        if (!online) {
          online = true;
          onJoin(me);
        }
        const visible = scenePlayers([...state.players], activeScene);
        const sceneState = state.sceneStates?.get?.(activeScene);
        onStatus(`${me.name} · ${visible.length} 人在线`);
        // 服务端 schema 广播完整玩家表，这里按场景过滤后再交给渲染层。
        // 房间上限 24 人，全量遍历 + 过滤的量级可以接受；场景数量增加时
        // 也只需换过滤维度，不必改服务端广播。
        onPeers(visible.filter(([id]) => id !== joined.sessionId));
        // 灯 / 投影幕按场景读取；新加入时是快照，之后是服务端权威变更。
        // 旧版服务端没有 sceneStates 时，办公室回退到房间级字段，避免误关灯。
        const nextState = sceneState
          ? { lightsOn: sceneState.lightsOn, screenLowered: sceneState.screenLowered }
          : activeScene === 'office' && typeof state.lightsOn === 'boolean'
            ? { lightsOn: state.lightsOn, screenLowered: state.screenLowered }
            : null;
        if (nextState && typeof nextState.lightsOn === 'boolean' && typeof nextState.screenLowered === 'boolean') {
          const last = lastInteractState.get(activeScene);
          if (!last || last.lightsOn !== nextState.lightsOn || last.screenLowered !== nextState.screenLowered) {
            lastInteractState.set(activeScene, nextState);
            onInteractState?.(nextState, activeScene);
          }
        }
      }

      joined.onStateChange(sync);
      joined.onMessage('seat-result', message => {
        // 切换场景后旧场景的座位结果不再影响当前界面。
        if (message?.sceneId && message.sceneId !== activeScene) return;
        onSeatResult?.(message);
      });
      joined.onMessage('interact', message => {
        if (!message || typeof message !== 'object') return;
        // 同场景才播放：服务端已经按场景推送，这里再兜一层客户端过滤。
        if ((message.sceneId ?? 'office') !== activeScene) return;
        // 广播发给同场景所有人（含发起者）：pulse 由服务端广播播放，
        // 这样被拒绝时本地不会留下只有自己看得见的 ghost 动画。
        onInteract?.(message);
      });
      joined.onMessage('interact-result', message => {
        if (message?.sceneId && message.sceneId !== activeScene) return;
        onInteractResult?.(message);
      });
      joined.onMessage('scene-changed', message => {
        if (!message || typeof message !== 'object') return;
        if (message.sessionId === joined.sessionId) {
          if (message.ok === false) {
            if (!pendingScene || (message.request !== null && message.request !== pendingScene.request)) return;
            pendingScene = null;
            onSceneError?.(message);
            return;
          }
          activeScene = isSceneId(message.sceneId) ? message.sceneId : activeScene;
          pendingScene = null;
          sceneAckPending = activeScene;
          lastPose = null;
          // 强制下一次 sync 重新下发目标场景状态，覆盖场景重建后的本地值。
          lastInteractState.delete(activeScene);
          onSceneChange?.(message);
          // 在 main 完成 loadScene 之后，用最新 schema 重建同场景 peers / 互动状态。
          // 顺序有意：loadScene 先应用本地缓存保证视觉连续，这里再用服务端快照覆盖。
          sync(joined.state);
          return;
        }
        // 其他玩家切换场景：立即按新的 sceneId 过滤 peers。
        sync(joined.state);
      });
      joined.onLeave(() => {
        // 旧房间的 leave 可能晚于新连接到达，别清掉新连接的 room。
        if (room !== joined) return;
        room = null;
        online = false;
        lastPose = null;
        sceneAckPending = null;
        // 断线期间本地互动不会发出去；重连后强制用服务端快照覆盖。
        lastInteractState.clear();
        if (pendingScene) {
          const request = pendingScene.request;
          pendingScene = null;
          onSceneError?.({ ok: false, reason: 'disconnected', sceneId: activeScene, request });
        }
        onPeers([]);
        onSeatResult({ disconnected: true });
        if (stopped) return;
        handleFailure('连接中断');
      });
      sync(joined.state);
    } catch (error) {
      connecting = false;
      // 服务端在 onJoin 拒绝不一致的 hash；这是部署版本错误，重试没有意义。
      const detail = String(error?.message ?? error);
      if (detail.includes('config-mismatch')) {
        configMismatch = true;
        stopped = true;
        online = false;
        onStatus('配置版本不一致 · 客户端与服务端场景配置不同，请刷新页面');
        console.error('multiplayer: 客户端与服务端场景配置 hash 不一致', error);
        return;
      }
      console.warn('multiplayer: 加入房间失败', error);
      handleFailure('单人模式');
    }
  }

  void connect();
  return {
    get online() { return online; },
    get sessionId() { return room?.sessionId ?? ''; },
    get sceneId() { return activeScene; },
    get switching() { return Boolean(pendingScene); },
    pose(x, z, heading, force = false) {
      // 切换确认前不发送旧场景坐标，避免服务端已换场景后接受错位 pose。
      if (!online || pendingScene) return;
      const now = performance.now();
      if (!force && now - lastSent < 65) return;
      if (!force && lastPose && Math.hypot(x - lastPose.x, z - lastPose.z) < .008 && Math.abs(heading - lastPose.heading) < .015) return;
      lastPose = { x, z, heading };
      lastSent = now;
      room.send('pose', lastPose);
    },
    sit(seatId, request) {
      if (pendingScene) return;
      room?.send('sit', { seatId, request });
    },
    stand() {
      if (!online || pendingScene) return;
      lastPose = null;
      room.send('stand');
    },
    // 在线切换场景：返回 false 表示当前不可发（离线 / 已在目标场景 / 非白名单）。
    switchScene(sceneId, request) {
      if (!online || !room || pendingScene) return false;
      if (!isSceneId(sceneId) || sceneId === activeScene) return false;
      pendingScene = { sceneId, request };
      room.send('switch-scene', { sceneId, request });
      return true;
    },
    // 返回是否真的发给了服务端；单机模式只保留本地表现。
    interact(objectId, action) {
      if (!online || !room || pendingScene) return false;
      room.send('interact', { objectId, action });
      return true;
    },
    // createSpace.destroy 用：停止重连、移除所有房间监听并主动 leave。
    // 幂等，且会取消尚未完成的 join（join 完成后由 connect() 自己 leave）。
    stop() {
      if (stopped) return false;
      stopped = true;
      if (retryTimer) {
        clearTimeout(retryTimer);
        retryTimer = null;
      }
      const leaving = room;
      room = null;
      online = false;
      lastPose = null;
      sceneAckPending = null;
      pendingScene = null;
      if (leaving) {
        leaving.removeAllListeners();
        leaving.leave().catch(() => { /* 已经断开 */ });
      }
      return true;
    },
  };
}
