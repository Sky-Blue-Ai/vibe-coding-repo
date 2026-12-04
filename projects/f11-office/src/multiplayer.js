import { Client } from '@colyseus/sdk';

// 联机服务地址解析顺序：URL 参数 ?server= → window.F11_OFFICE_SERVER → 同源。
// 静态托管（如 GitHub Pages）没有 Node 后端，需指向单独部署的 Colyseus 服务，
// 例如 https://office.example.com 或 ws://localhost:3000。
export function officeServer() {
  const fromQuery = new URLSearchParams(window.location.search).get('server');
  return (fromQuery || window.F11_OFFICE_SERVER || window.location.origin).trim();
}

export function connectOffice(name, { onStatus, onJoin, onPeers, onSeatResult }) {
  const client = new Client(officeServer());
  let room = null, online = false, lastPose = null, lastSent = -Infinity;

  async function connect() {
    onStatus('连接多人房间…');
    try {
      const joined = await client.join('office', { name });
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
      }
      joined.onStateChange(sync);
      joined.onMessage('seat-result', onSeatResult);
      joined.onLeave(() => {
        room = null;
        online = false;
        lastPose = null;
        onPeers([]);
        onSeatResult({ disconnected: true });
        onStatus('连接中断，正在重连');
        setTimeout(connect, 1500);
      });
      sync(joined.state);
    } catch {
      onStatus('单人模式 · 正在重试连接');
      setTimeout(connect, 2500);
    }
  }

  void connect();
  return {
    get online() { return online; },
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
  };
}
