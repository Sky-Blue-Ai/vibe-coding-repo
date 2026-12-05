#!/usr/bin/env node
// Docker 镜像冒烟检查（CI 用，无浏览器依赖）：
//   1. GET /health 返回 200、ok:true，且不含 roomId 等内部标识；
//   2. 用真实 Colyseus 客户端按 /health 下发的 configHash + buildVersion 加入 office；
//   3. 房间 state 里能看到自己，确认镜像里的 server / src / config 装配完整。
//
// 用法：node scripts/check-docker.mjs [--url http://127.0.0.1:3000] [--timeout 20000]
import { Client } from '@colyseus/sdk';

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : fallback;
};
const baseUrl = option('--url', 'http://127.0.0.1:3000').replace(/\/+$/, '');
const timeoutMs = Number(option('--timeout', 20000));
const serverUrl = baseUrl.replace(/^http/, 'ws');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function waitFor(check, label) {
  const start = Date.now();
  for (;;) {
    const value = await check().catch(() => false);
    if (value) return value;
    if (Date.now() - start > timeoutMs) throw new Error(`等待超时：${label}`);
    await sleep(100);
  }
}

async function fetchHealth() {
  const response = await fetch(`${baseUrl}/health`);
  assert(response.ok, `GET /health 返回 ${response.status}`);
  const health = await response.json();
  assert(health.ok === true, '/health 必须返回 ok:true');
  assert(health.status !== 'error', '/health 不能处于 error 状态');
  assert(Number.isInteger(health.rooms?.count) && health.rooms.count >= 1, '/health rooms.count 必须 >= 1');
  assert(health.configHash && health.buildVersion, '/health 必须暴露 configHash / buildVersion');
  for (const item of health.rooms.items ?? []) {
    assert(!('roomId' in item), '/health 不应暴露 roomId');
    assert(!('maxClients' in item), '/health 房间项只应包含 clients / locked');
  }
  return health;
}

async function main() {
  const health = await waitFor(fetchHealth, '/health 就绪');
  const client = new Client(serverUrl);
  let room;
  try {
    room = await waitFor(async () => {
      try {
        return await client.join('office', {
          name: 'docker 探针',
          sceneId: 'office',
          configHash: health.configHash,
          buildVersion: health.buildVersion,
        });
      } catch {
        return false;
      }
    }, 'join office 房间');
    await waitFor(
      async () => room.state?.players?.size >= 1,
      '房间 state 出现玩家',
    );
    const me = room.state.players.get(room.sessionId);
    assert(me, '加入后 state.players 里应包含自己');
    assert(me.sceneId === 'office', `加入场景应为 office，实际 ${me.sceneId}`);
    console.log(
      `docker 冒烟通过：/health status=${health.status} rooms=${health.rooms.count} `
      + `online=${health.online}；客户端已加入 ${me.sceneId}`,
    );
  } finally {
    await room?.leave().catch(() => {});
  }
}

main().catch(error => {
  console.error(`docker 冒烟失败：${error?.stack ?? error}`);
  process.exit(1);
});