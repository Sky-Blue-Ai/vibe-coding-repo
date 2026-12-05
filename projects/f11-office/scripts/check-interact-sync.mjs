#!/usr/bin/env node
// B4 双客户端互动同步检查（无浏览器依赖）：
//   1. A 按咖啡机 / 切投影幕 / 开灯，B 在 500ms 内收到广播；
//   2. A 从 >2m 处操作被服务端拒绝，B 的状态不变；
//   3. 每客户端 1 秒最多 4 次互动，超限消息被丢弃；
//   4. A 刷新（重新 join）后灯 / 投影幕状态与服务端一致。
//
// 用法：node scripts/check-interact-sync.mjs [--port 5204] [--report /tmp/b4.json]
// 脚本会自己启动 server/index.js（仅 WS，不需要 dist），结束时关闭；
// 启动前先探测端口，被占用时直接报错，不会误连到别的 worktree 的服务。
import { spawn } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@colyseus/sdk';
import { destinations } from '../src/layout.js';
import { fetchServerVersion } from './server-version.mjs';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const option = (name, fallback) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : fallback;
};
const port = Number(option('--port', 5204));
const reportPath = option('--report', '');
const baseUrl = `http://127.0.0.1:${port}`;
const serverUrl = `ws://127.0.0.1:${port}`;
const LATENCY_BUDGET = 500;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function waitFor(check, timeout = 20000, interval = 100) {
  const start = Date.now();
  for (;;) {
    const value = await check().catch(() => false);
    if (value) return value;
    if (Date.now() - start > timeout) throw new Error('timed out waiting for condition');
    await sleep(interval);
  }
}

// 端口必须是空闲的：若 5204 被别的 worktree 占用，直接报错退出，
// 而不是连到别人的服务上产生「误连通过」。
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
    throw new Error(`端口 ${value} 已被占用（可能属于另一个 worktree）；请用 --port 指定一个空闲端口`);
  }
}

async function startServer() {
  const child = spawn(process.execPath, ['server/index.js'], {
    cwd: projectRoot,
    env: { ...process.env, PORT: String(port), OFFICE_HOST: '127.0.0.1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout.on('data', chunk => { output += chunk; });
  child.stderr.on('data', chunk => { output += chunk; });
  await waitFor(async () => (await fetch(`${baseUrl}/`)).status > 0, 20000);
  return { child, output: () => output };
}

function waitForState(room, predicate, timeout = 2000) {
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

function nextMessage(room, type, predicate = () => true, timeout = 2000) {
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

function collectMessages(room, type, duration) {
  return new Promise(resolve => {
    const messages = [];
    const off = room.onMessage(type, message => messages.push(message));
    setTimeout(() => { off(); resolve(messages); }, duration);
  });
}

async function join(client, name, version) {
  const room = await waitFor(async () => {
    try {
      return await client.join('office', { name, ...version });
    } catch {
      return false;
    }
  }, 20000, 150);
  await waitForState(room, state => state?.players?.size >= 1);
  return room;
}

async function main() {
  await assertPortFree(port);
  const server = await startServer();
  const version = await fetchServerVersion(baseUrl);
  let a, b, a2;
  const report = { url: serverUrl, version, latencies: {}, denials: {}, rateLimit: {}, refresh: {} };
  try {
    const clientA = new Client(serverUrl);
    const clientB = new Client(serverUrl);
    a = await join(clientA, '同步探针 A', version);
    b = await join(clientB, '同步探针 B', version);
    const sessionA = a.sessionId;
    // 发起者也会收到自己的广播；这里注册空处理器避免 SDK 的未注册警告。
    a.onMessage('interact', () => {});
    a.onMessage('interact-result', () => {});

    // 每个物件都要求 2m 内：走到各自可走的位置，服务端用这个 pose 校验距离。
    const nearCoffee = [3.9, 5.0];
    const standAt = async ([x, z]) => {
      a.send('pose', { x, z, heading: 0 });
      await waitForState(a, state => {
        const me = state.players.get(sessionA);
        return Boolean(me) && Math.hypot(me.x - x, me.z - z) < .01;
      });
    };
    await standAt(nearCoffee);

    // 1. 咖啡机：一次性动画事件。
    await measure('coffee', () => a.send('interact', { objectId: 'coffee', action: 'start' }),
      m => m.objectId === 'coffee' && m.event === 'start');

    // 2. 投影幕：持久状态，B 既收到广播也收到 schema 更新。
    await standAt([-2.53, -2.95]);
    await measure('screen', () => a.send('interact', { objectId: 'screen', action: 'toggle' }),
      m => m.objectId === 'screen' && m.state?.screen === true);
    await waitForState(b, state => state.sceneStates.get('office').objects.get('screen') === true);

    // 3. 灯：持久状态。
    await standAt([4.7, 5.4]);
    await measure('lights', () => a.send('interact', { objectId: 'lights', action: 'toggle' }),
      m => m.objectId === 'lights' && m.state?.lights === false);
    await waitForState(b, state => state.sceneStates.get('office').objects.get('lights') === false);

    // 4. 距离外操作：把 A 挪到入口，远高于 2m；B 不应看到任何互动。
    const [entryX, entryZ] = destinations.entry.point;
    a.send('pose', { x: entryX, z: entryZ, heading: 0 });
    await waitForState(a, state => {
      const me = state.players.get(sessionA);
      return Boolean(me) && Math.hypot(me.x - entryX, me.z - entryZ) < .01;
    });
    const denial = nextMessage(a, 'interact-result', m => m.accepted === false);
    const bSilent = collectMessages(b, 'interact', 500);
    a.send('interact', { objectId: 'lights', action: 'toggle' });
    const denied = await denial;
    const leaked = await bSilent;
    report.denials.far = {
      reason: denied.message.reason,
      accepted: denied.message.accepted,
      broadcastToB: leaked.length,
      state: {
        lights: b.state.sceneStates.get('office').objects.get('lights'),
        screen: b.state.sceneStates.get('office').objects.get('screen'),
      },
    };
    if (denied.message.reason !== 'too-far') throw new Error(`expected too-far, got ${denied.message.reason}`);
    if (leaked.length) throw new Error('far interaction leaked to other clients');
    if (b.state.sceneStates.get('office').objects.get('lights') !== false) {
      throw new Error('far interaction changed the authoritative state');
    }

    // 5. 限流：等窗口滑空，站回咖啡机，快速发 5 次；只应有 4 次被广播。
    await sleep(1100);
    await standAt(nearCoffee);
    const rateDenial = nextMessage(a, 'interact-result',
      m => m.accepted === false && m.reason === 'rate-limit', 2000);
    const received = collectMessages(b, 'interact', 600);
    for (let i = 0; i < 5; i++) a.send('interact', { objectId: 'coffee', action: 'start' });
    const bursts = await received;
    const rate = await rateDenial;
    report.rateLimit = { sent: 5, broadcast: bursts.length, denial: rate.message.reason };
    if (bursts.length !== 4) throw new Error(`rate limit expected 4 broadcasts, got ${bursts.length}`);

    // 6. 刷新：A 离开再以新 session 加入，状态应从 schema 快照恢复。
    await a.leave();
    a = null;
    const clientA2 = new Client(serverUrl);
    a2 = await join(clientA2, '同步探针 A2', version);
    await waitForState(a2, state => {
      const office = state.sceneStates.get('office');
      return office.objects.get('screen') === true && office.objects.get('lights') === false;
    });
    report.refresh = {
      lights: a2.state.sceneStates.get('office').objects.get('lights'),
      screen: a2.state.sceneStates.get('office').objects.get('screen'),
      players: a2.state.players.size,
    };

    console.log(JSON.stringify(report, null, 2));
    if (reportPath) await writeFile(reportPath, JSON.stringify(report, null, 2));
    console.error('\nOK: 双客户端互动同步、距离拒绝、限流与刷新恢复全部通过');
  } finally {
    for (const room of [a, a2, b]) await room?.leave().catch(() => {});
    server.child.kill('SIGKILL');
  }

  async function measure(name, send, predicate) {
    const received = nextMessage(b, 'interact', predicate);
    const sentAt = performance.now();
    send();
    const { at, message } = await received;
    const latency = Math.round((at - sentAt) * 10) / 10;
    report.latencies[name] = { ms: latency, message };
    if (latency > LATENCY_BUDGET) throw new Error(`${name} latency ${latency}ms exceeds ${LATENCY_BUDGET}ms`);
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});