import express from 'express';
import { Server, matchMaker } from '@colyseus/core';
import { WebSocketTransport } from '@colyseus/ws-transport';
import {
  buildVersion, configHash, sceneOrder, schemaVersion,
} from '../src/layout.js';
import { OfficeRoom } from './office-room.js';

const development = process.argv.includes('--dev');
const host = process.env.OFFICE_HOST || (development ? '127.0.0.1' : '0.0.0.0');
const port = Number(process.env.PORT || (development ? 5173 : 3000));
const game = new Server({
  greet: false,
  transport: new WebSocketTransport({ maxPayload: 4096, pingInterval: 5000, pingMaxRetries: 2 }),
  async express(app) {
    // 部署探针：暴露当前服务端加载的场景配置指纹，便于确认静态前端与
    // 房间服务是否来自同一份 config/scenes。
    app.get('/health', (_request, response) => {
      response.json({
        ok: true,
        schemaVersion,
        configHash,
        buildVersion,
        scenes: sceneOrder,
      });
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
      app.use(express.static('dist'));
    }
  },
});
game.define('office', OfficeRoom);
await game.listen(port, host);
await matchMaker.createRoom('office', {});
console.log(`办公室 Demo 及多人房间已启动 · http://${host}:${port}/`);
