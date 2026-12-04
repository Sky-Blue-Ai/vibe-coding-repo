import { Client } from '@colyseus/sdk';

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
  onStatus, onJoin, onPeers, onSeatResult, onInteract, onInteractState, onInteractResult,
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

  let room = null, online = false, lastPose = null, lastSent = -Infinity;
  let attempts = 0, retryTimer = null, connecting = false, stopped = false;
  // 只在房间级互动状态真正变化时通知界面，避免 15Hz 的 pose 同步反复触发。
  let lastInteractState = { lightsOn: null, screenLowered: null };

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
      const joined = await client.join('office', { name });
      connecting = false;
      if (stopped) {
        try { await joined.leave(); } catch { /* 已经断开 */ }
        return;
      }
      if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
      attempts = 0;
      room = joined;

      function sync(state) {
        const me = state?.players?.get(joined.sessionId);
        if (!me || room !== joined) return;
        if (!online) {
          online = true;
          onJoin(me);
        }
        onStatus(`${me.name} · ${state.players.size} 人在线`);
        onPeers([...state.players].filter(([id]) => id !== joined.sessionId));
        // 灯 / 投影幕随 schema 到达：新加入时是快照，之后是服务端权威变更。
        // 旧版服务端没有这两个字段时不动本地状态，避免误把灯关掉。
        if (typeof state.lightsOn === 'boolean' && typeof state.screenLowered === 'boolean') {
          const lightsOn = state.lightsOn;
          const screenLowered = state.screenLowered;
          if (lightsOn !== lastInteractState.lightsOn || screenLowered !== lastInteractState.screenLowered) {
            lastInteractState = { lightsOn, screenLowered };
            onInteractState?.(lastInteractState);
          }
        }
      }

      joined.onStateChange(sync);
      joined.onMessage('seat-result', onSeatResult);
      joined.onMessage('interact', message => {
        if (!message || typeof message !== 'object') return;
        // 广播发给所有人（含发起者）：pulse 由发起者从服务端广播播放，
        // 这样被拒绝时本地不会留下只有自己看得见的 ghost 动画。
        onInteract?.(message);
      });
      joined.onMessage('interact-result', message => onInteractResult?.(message));
      joined.onLeave(() => {
        // 旧房间的 leave 可能晚于新连接到达，别清掉新连接的 room。
        if (room !== joined) return;
        room = null;
        online = false;
        lastPose = null;
        // 断线期间本地互动不会发出去；重连后强制用服务端快照覆盖。
        lastInteractState = { lightsOn: null, screenLowered: null };
        onPeers([]);
        onSeatResult({ disconnected: true });
        if (stopped) return;
        handleFailure('连接中断');
      });
      sync(joined.state);
    } catch (error) {
      connecting = false;
      console.warn('multiplayer: 加入房间失败', error);
      handleFailure('单人模式');
    }
  }

  void connect();
  return {
    get online() { return online; },
    get sessionId() { return room?.sessionId ?? ''; },
    pose(x, z, heading, force = false) {
      const now = performance.now();
      if (!online || (!force && now - lastSent < 65)) return;
      if (!force && lastPose && Math.hypot(x - lastPose.x, z - lastPose.z) < .008 && Math.abs(heading - lastPose.heading) < .015) return;
      lastPose = { x, z, heading };
      lastSent = now;
      room.send('pose', lastPose);
    },
    sit(seatId, request) {
      room?.send('sit', { seatId, request });
    },
    stand() {
      if (!online) return;
      lastPose = null;
      room.send('stand');
    },
    // 返回是否真的发给了服务端；单机模式只保留本地表现。
    interact(objectId, action) {
      if (!online || !room) return false;
      room.send('interact', { objectId, action });
      return true;
    },
  };
}
