import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { Server, matchMaker } from '@colyseus/core';
import { WebSocketTransport } from '@colyseus/ws-transport';
import {
  buildVersion, configHash, sceneOrder, schemaVersion,
} from '../src/layout.js';
import { OfficeRoom } from './office-room.js';

const development = process.argv.includes('--dev');
const host = process.env.OFFICE_HOST || (development ? '127.0.0.1' : '0.0.0.0');
const port = Number.parseInt(process.env.PORT ?? '', 10) || (development ? 5173 : 3000);
// 自托管调试开关：默认关闭。开启后生产服务会在返回的 index.html 里注入
// window.F11_ALLOW_TELEPORT = true。该全局变量为 S2b 传送功能预留，
// 当前发布构建不消费它（注入后没有可见效果）；见 DEPLOY.md。
const allowTeleport = /^(1|true|yes|on)$/i.test(String(process.env.ALLOW_TELEPORT ?? '').trim());
// 测试 / 集成脚本会在没有 dist 的目录里直接启动服务，探测不应因此崩溃。
const distDir = fileURLToPath(new URL('../dist/', import.meta.url));

// 探针只暴露房间规模与可加入状态，不返回 roomId 等内部标识。
function roomSnapshot(room) {
  return {
    clients: Number(room.clients ?? 0),
    locked: Boolean(room.locked),
  };
}

// 部署探针：除配置 / 代码版本指纹外，返回在线人数与实际房间列表。
// 版本字段保持在顶层，兼容 scripts/server-version.mjs 等既有集成脚本。
async function healthPayload() {
  const rooms = (await matchMaker.query({ name: 'office' })).map(roomSnapshot);
  const online = rooms.reduce((total, room) => total + room.clients, 0);
  return {
    ok: true,
    status: rooms.length === 0 ? 'no-room' : rooms.some(room => room.locked) ? 'locked' : 'open',
    uptimeSeconds: Math.round(process.uptime()),
    online,
    rooms: {
      count: rooms.length,
      totalClients: online,
      items: rooms,
    },
    schemaVersion,
    configHash,
    buildVersion,
    scenes: sceneOrder,
    allowTeleport,
  };
}

const game = new Server({
  greet: false,
  transport: new WebSocketTransport({ maxPayload: 4096, pingInterval: 5000, pingMaxRetries: 2 }),
  async express(app) {
    app.get('/health', async (_request, response) => {
      try {
        response.json(await healthPayload());
      } catch (error) {
        // 探针不向调用方泄露内部错误细节；排查信息只写服务端日志。
        console.error('/health 房间查询失败', error);
        response.status(503).json({
          ok: false,
          status: 'error',
          schemaVersion,
          configHash,
          buildVersion,
          scenes: sceneOrder,
        });
      }
    });
    if (development) {
      const { createServer } = await import('vite');
      const vite = await createServer({
        server: { middlewareMode: true, host, port, ws: { host, port: port + 1 } },
        appType: 'spa',
      });
      app.use(vite.middlewares);
      game.onShutdown(() => vite.close());
    } else {
      // 生产静态资源固定按本文件位置解析，不依赖启动目录（Docker / npm run preview 通用）。
      const indexFile = join(distDir, 'index.html');
      if (allowTeleport && existsSync(indexFile)) {
        const injected = readFileSync(indexFile, 'utf8').replace(
          '</head>',
          '  <script>window.F11_ALLOW_TELEPORT = true;</script>\n</head>',
        );
        const sendIndex = (_request, response) => response.type('html').send(injected);
        app.get(['/', '/index.html'], sendIndex);
      } else if (allowTeleport) {
        console.warn('ALLOW_TELEPORT 已开启，但未找到 dist/index.html；请先执行 npm run build');
      }
      app.use(express.static(distDir));
    }
  },
});
// 传送开关只从本进程环境变量进入房间类；不要通过 createRoom / join options
// 传递，客户端可以伪造房间 options。
OfficeRoom.allowTeleport = allowTeleport;
game.define('office', OfficeRoom);
await game.listen(port, host);
await matchMaker.createRoom('office', {});
console.log(`办公室 Demo 及多人房间已启动 · http://${host}:${port}/`);
