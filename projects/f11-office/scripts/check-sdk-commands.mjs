#!/usr/bin/env node
// S2b 宿主命令的服务端契约检查（无浏览器依赖，直接驱动 Colyseus 客户端）：
//   1. set-name：合法改名同房间 500ms 内可见；空名 / 超长名返回 invalid-name；
//   2. teleport 默认（ALLOW_TELEPORT 未开启）返回 not-authorized，位置不变；
//   3. ALLOW_TELEPORT=1 重启后：可走点成功、墙内 / 越界返回 not-walkable、
//      非法场景返回 bad-scene；跨场景传送更新 sceneId，同场景其他人随之不可见；
//   4. switch-scene 成功与失败各自只收到一条 scene-changed ack。
//
// 用法：node scripts/check-sdk-commands.mjs [--port 5215] [--report /tmp/f11-sdk-commands.json]
// 脚本自己启动 / 重启 server/index.js，结束时关闭。
import { spawn } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@colyseus/sdk';
import { scenes, sceneOrder } from '../src/layout.js';
import { canWalkInScene } from '../src/roomRules.js';
import { fetchServerVersion } from './server-version.mjs';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const option = (name, fallback) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : fallback;
};
const port = Number(option('--port', 5215));
const reportPath = option('--report', '');
const baseUrl = `http://127.0.0.1:${port}`;
const serverUrl = `ws://127.0.0.1:${port}`;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function waitFor(check, timeout = 20000, interval = 100) {
  const start = Date.now();
  for (;;) {
    let value;
    try {
      value = await check();
    } catch {
      value = false;
    }
    if (value) return value;
    if (Date.now() - start > timeout) throw new Error('timed out waiting for condition');
    await sleep(interval);
  }
}

function portFree(value) {
  return new Promise(resolve => {
    const probe = net.createServer();
    probe.once('error', () => resolve(false));
    probe.once('listening', () => probe.close(() => resolve(true)));
    probe.listen(value, '127.0.0.1');
  });
}

async function assertPortFree(value) {
  if (!(await portFree(value))) {
    throw new Error(`端口 ${value} 已被占用（可能属于另一个 worktree）；请用 --port 指定空闲端口`);
  }
}

async function startServer({ allowTeleport }) {
  const child = spawn(process.execPath, ['server/index.js'], {
    cwd: projectRoot,
    env: {
      ...process.env,
      PORT: String(port),
      OFFICE_HOST: '127.0.0.1',
      ALLOW_TELEPORT: allowTeleport ? '1' : '0',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout.on('data', chunk => { output += chunk; });
  child.stderr.on('data', chunk => { output += chunk; });
  await waitFor(async () => (await fetch(`${baseUrl}/`)).status > 0, 20000);
  return { child, output: () => output };
}

async function stopServer(server) {
  if (!server) return;
  server.child.kill('SIGTERM');
  await waitFor(() => server.child.exitCode !== null || server.child.killed, 5000, 50);
  await waitFor(() => portFree(port), 5000, 50);
}

function waitForState(room, predicate, timeout = 3000) {
  return new Promise((resolve, reject) => {
    if (predicate(room.state)) { resolve(room.state); return; }
    const timer = setTimeout(() => {
      room.onStateChange.remove(check);
      reject(new Error('timed out waiting for room state'));
    }, timeout);
    function check(state) {
      if (!predicate(state)) return;
      clearTimeout(timer);
      room.onStateChange.remove(check);
      resolve(state);
    }
    room.onStateChange(check);
  });
}

function nextMessage(room, type, predicate = () => true, timeout = 3000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      off();
      reject(new Error(`timed out waiting for "${type}"`));
    }, timeout);
    const off = room.onMessage(type, message => {
      if (!predicate(message)) return;
      clearTimeout(timer);
      off();
      resolve({ message, at: performance.now() });
    });
  });
}

async function collectMessages(room, type, duration, predicate = () => true) {
  const messages = [];
  const off = room.onMessage(type, message => {
    if (predicate(message)) messages.push({ message, at: performance.now() });
  });
  await sleep(duration);
  off();
  return messages;
}

async function join(client, name, sceneId, version) {
  const room = await waitFor(async () => {
    try {
      return await client.join('office', { name, sceneId, ...version });
    } catch {
      return false;
    }
  }, 20000, 150);
  await waitForState(room, state => state?.players?.size >= 1);
  return room;
}

// 找一个不可走、但紧邻可走格的点（墙 / 家具），比纯越界点更接近真实验收。
function findBlockedPoint(sceneId) {
  let fallback = null;
  for (let x = -10; x <= 10; x += .25) {
    for (let z = -6; z <= 6; z += .25) {
      if (canWalkInScene(sceneId, x, z)) continue;
      const neighbors = [[x + .25, z], [x - .25, z], [x, z + .25], [x, z - .25]];
      const walkable = neighbors.filter(([nx, nz]) => canWalkInScene(sceneId, nx, nz)).length;
      if (walkable === 0) continue;
      // 三面可走的不可走点更像墙体 / 家具内部，而不是场景边界外。
      if (walkable >= 3) return [x, z];
      fallback ??= [x, z];
    }
  }
  return fallback;
}

// 找一个与起点至少 2m 的可走点，避免「传送到原出生点」无法证明位置变化。
function findFarWalkablePoint(sceneId, [fromX, fromZ]) {
  for (let x = -10; x <= 10; x += .5) {
    for (let z = -6; z <= 6; z += .5) {
      if (canWalkInScene(sceneId, x, z) && Math.hypot(x - fromX, z - fromZ) >= 2) return [x, z];
    }
  }
  return null;
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function phaseDefault() {
  const server = await startServer({ allowTeleport: false });
  const rooms = [];
  try {
    const version = await fetchServerVersion(baseUrl);
    const clientA = new Client(serverUrl);
    const clientB = new Client(serverUrl);
    const a = await join(clientA, '命令探针 A', 'office', version);
    rooms.push(a);
    const b = await join(clientB, '命令探针 B', 'office', version);
    rooms.push(b);
    const sessionA = a.sessionId;
    const sessionB = b.sessionId;
    await waitForState(a, state => state.players.size >= 2);
    await waitForState(b, state => state.players.size >= 2);

    const report = {};

    // ── 1. 改名：清洗 + 同行可见延迟 ─────────────────────────
    const beforeRename = { x: a.state.players.get(sessionA).x, z: a.state.players.get(sessionA).z };
    const renameSentAt = performance.now();
    a.send('set-name', { name: '  新名字  B  ', request: 1 });
    const ack = await nextMessage(a, 'name-changed', message => message.request === 1);
    assert(ack.message.ok === true, 'valid rename must be accepted');
    assert(ack.message.name === '新名字 B', `server must clean the name, got ${ack.message.name}`);
    await waitForState(b, state => state.players.get(sessionA)?.name === '新名字 B', 1000, 10);
    const peerVisibleMs = Math.round((performance.now() - renameSentAt) * 10) / 10;
    assert(peerVisibleMs < 500, `peer must see the new name within 500ms, took ${peerVisibleMs}ms`);
    report.rename = {
      sentName: '  新名字  B  ',
      storedName: ack.message.name,
      peerObservedName: b.state.players.get(sessionA).name,
      peerVisibleMs,
    };
    const afterRename = a.state.players.get(sessionA);
    assert(Math.hypot(afterRename.x - beforeRename.x, afterRename.z - beforeRename.z) < .001,
      'rename must not move the player');

    // 非法名字：空串 / 超长（13 个字符）都返回 invalid-name，状态不变。
    for (const [request, value] of [[2, '   '], [3, 'x'.repeat(13)]]) {
      const invalid = nextMessage(a, 'name-changed', message => message.request === request);
      a.send('set-name', { name: value, request });
      const denied = await invalid;
      assert(denied.message.ok === false && denied.message.reason === 'invalid-name',
        `invalid name must be rejected: ${JSON.stringify(denied.message)}`);
    }
    await sleep(80);
    assert(a.state.players.get(sessionA).name === '新名字 B', 'invalid names must not change state');
    report.invalidName = { codes: ['invalid-name', 'invalid-name'], nameAfter: a.state.players.get(sessionA).name };

    // ── 2. 默认禁止联机传送 ───────────────────────────────────
    const beforeTeleport = a.state.players.get(sessionA);
    const walkable = scenes.office.spawn;
    const deniedTeleport = nextMessage(a, 'teleport-result', message => message.request === 10);
    a.send('teleport', { sceneId: 'office', x: walkable[0], z: walkable[1], request: 10 });
    const denied = await deniedTeleport;
    assert(denied.message.ok === false && denied.message.reason === 'not-authorized',
      `default teleport must be not-authorized: ${JSON.stringify(denied.message)}`);
    await sleep(80);
    const afterDenied = a.state.players.get(sessionA);
    assert(afterDenied.sceneId === 'office'
      && Math.hypot(afterDenied.x - beforeTeleport.x, afterDenied.z - beforeTeleport.z) < .001,
    'denied teleport must not move the player');
    report.teleportDefault = {
      reason: denied.message.reason,
      sceneId: afterDenied.sceneId,
      x: afterDenied.x,
      z: afterDenied.z,
    };

    // ── 3. switch-scene ack 只触发一次 ───────────────────────
    const success = collectMessages(a, 'scene-changed', 600,
      message => message.request === 20);
    a.send('switch-scene', { sceneId: 'rooftop', request: 20 });
    const successMessages = await success;
    assert(successMessages.length === 1, `success ack must be exactly once, got ${successMessages.length}`);
    assert(successMessages[0].message.ok === true, 'switch success ack must be ok');
    assert(a.state.players.get(sessionA).sceneId === 'rooftop', 'server must move the player to rooftop');
    await waitForState(b, state => state.players.get(sessionA)?.sceneId === 'rooftop');
    report.switchScene = {
      successAcks: successMessages.length,
      sceneId: a.state.players.get(sessionA).sceneId,
      peerSceneId: b.state.players.get(sessionA).sceneId,
    };

    // 失败 ack（未知场景 / 同场景）每次也只一条。
    const failAcks = collectMessages(a, 'scene-changed', 600,
      message => message.request === 21);
    a.send('switch-scene', { sceneId: 'lobby', request: 21 });
    const failMessages = await failAcks;
    assert(failMessages.length === 1, `failure ack must be exactly once, got ${failMessages.length}`);
    assert(failMessages[0].message.ok === false && failMessages[0].message.reason === 'unknown-scene',
      `unknown scene reason: ${failMessages[0].message.reason}`);
    report.switchScene.failureAcks = failMessages.length;
    report.switchScene.failureReason = failMessages[0].message.reason;

    return report;
  } finally {
    for (const room of rooms) await room.leave().catch(() => {});
    await stopServer(server);
  }
}

async function phaseAllowTeleport() {
  const server = await startServer({ allowTeleport: true });
  const rooms = [];
  try {
    const version = await fetchServerVersion(baseUrl);
    const clientA = new Client(serverUrl);
    const clientB = new Client(serverUrl);
    const a = await join(clientA, '传送探针 A', 'office', version);
    rooms.push(a);
    const b = await join(clientB, '传送探针 B', 'office', version);
    rooms.push(b);
    const sessionA = a.sessionId;
    await waitForState(a, state => state.players.size >= 2);

    const report = {};

    // 同场景可走点（与出生点相距 ≥2m）：成功并写入服务端坐标。
    const [startX, startZ] = scenes.office.spawn;
    const target = findFarWalkablePoint('office', [startX, startZ]);
    assert(target, 'office needs a far walkable point');
    const ok = nextMessage(a, 'teleport-result', message => message.request === 30);
    a.send('teleport', { sceneId: 'office', x: target[0], z: target[1], request: 30 });
    const accepted = await ok;
    assert(accepted.message.ok === true && accepted.message.reason === '',
      `walkable teleport must succeed: ${JSON.stringify(accepted.message)}`);
    await waitForState(a, state => {
      const me = state.players.get(sessionA);
      return Math.hypot(me.x - target[0], me.z - target[1]) < .01;
    });
    report.walkable = {
      from: [startX, startZ], x: target[0], z: target[1], distance: Math.hypot(target[0] - startX, target[1] - startZ),
    };

    // 墙内 / 越界点：not-walkable。
    const blocked = findBlockedPoint('office');
    const blockedAck = nextMessage(a, 'teleport-result', message => message.request === 31);
    a.send('teleport', {
      sceneId: 'office', x: blocked[0], z: blocked[1], request: 31,
    });
    const blockedResult = await blockedAck;
    assert(blockedResult.message.ok === false && blockedResult.message.reason === 'not-walkable',
      `blocked teleport reason: ${blockedResult.message.reason}`);
    const outsideAck = nextMessage(a, 'teleport-result', message => message.request === 32);
    a.send('teleport', { sceneId: 'office', x: 999, z: 999, request: 32 });
    const outsideResult = await outsideAck;
    assert(outsideResult.message.ok === false && outsideResult.message.reason === 'not-walkable',
      'out-of-bounds teleport must be not-walkable');
    report.rejected = {
      blockedPoint: blocked,
      blockedReason: blockedResult.message.reason,
      outsideReason: outsideResult.message.reason,
    };

    // 非法场景。
    const badSceneAck = nextMessage(a, 'teleport-result', message => message.request === 33);
    a.send('teleport', { sceneId: 'lobby', x: 0, z: 0, request: 33 });
    const badScene = await badSceneAck;
    assert(badScene.message.ok === false && badScene.message.reason === 'bad-scene',
      `bad scene reason: ${badScene.message.reason}`);
    report.badScene = badScene.message.reason;

    // 跨场景：天台出生点 → sceneId 变为 rooftop，办公室的 B 不再看到 A。
    const roof = scenes.rooftop.spawn;
    const crossAck = nextMessage(a, 'teleport-result', message => message.request === 34);
    a.send('teleport', { sceneId: 'rooftop', x: roof[0], z: roof[1], request: 34 });
    const cross = await crossAck;
    assert(cross.message.ok === true && cross.message.sceneId === 'rooftop',
      `cross-scene teleport: ${JSON.stringify(cross.message)}`);
    await waitForState(a, state => state.players.get(sessionA)?.sceneId === 'rooftop');
    await waitForState(b, state => state.players.get(sessionA)?.sceneId === 'rooftop');
    const bSeesA = [...b.state.players.values()]
      .some(player => player.sceneId === 'office' && player.name === '传送探针 A');
    assert(bSeesA === false, 'office peer must not see the teleported player in office');
    const own = a.state.players.get(sessionA);
    assert(Math.hypot(own.x - roof[0], own.z - roof[1]) < .01,
      'cross-scene teleport must land on the requested rooftop point');
    report.crossScene = {
      sceneId: own.sceneId,
      x: own.x,
      z: own.z,
      peerSceneId: b.state.players.get(sessionA).sceneId,
      peerStillVisibleInOffice: bSeesA,
    };

    // 跨场景后仍按目标场景的导航校验。
    const mismatchAck = nextMessage(a, 'teleport-result', message => message.request === 35);
    a.send('teleport', { sceneId: 'office', x: 999, z: 999, request: 35 });
    const mismatch = await mismatchAck;
    assert(mismatch.message.ok === false && mismatch.message.reason === 'not-walkable',
      'teleport must re-check the target scene navigation');
    report.targetSceneCheck = mismatch.message.reason;

    return report;
  } finally {
    for (const room of rooms) await room.leave().catch(() => {});
    await stopServer(server);
  }
}

async function main() {
  await assertPortFree(port);
  const report = {
    default: await phaseDefault(),
    allowTeleport: await phaseAllowTeleport(),
  };
  // 每个场景至少有一个可走点，报告用于人工核对坐标来源。
  report.sceneSpawns = Object.fromEntries(sceneOrder.map(id => [id, scenes[id].spawn]));
  if (reportPath) await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify(report, null, 2));
}

main().catch(error => {
  console.error('S2b 命令检查失败:', error);
  process.exitCode = 1;
});