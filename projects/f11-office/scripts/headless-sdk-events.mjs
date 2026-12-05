#!/usr/bin/env node
// S2a 联机事件检查：本机 Chrome + 真实 Colyseus 服务。
//   ready / join 各一次；peers 随在线列表变化；interact 由服务端广播回显一次；
//   sceneChange 在在线切换确认后一次；status 只在文案变化时派发；
//   destroy 之后所有回调停止。
//
// 用法：node scripts/headless-sdk-events.mjs [--port 5214] [--report /tmp/f11-sdk-events.json]
// 脚本自己启动 server/index.js --dev（Vite middleware + Colyseus），结束时关闭。
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import net from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@colyseus/sdk';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const option = (name, fallback) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : fallback;
};
const port = Number(option('--port', 5214));
const reportPath = option('--report', '');
const baseUrl = `http://127.0.0.1:${port}`;

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function waitFor(check, timeout = 30000, interval = 100) {
  const start = Date.now();
  for (;;) {
    const value = await check().catch(() => false);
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

async function startServer() {
  if (!(await portFree(port))) {
    throw new Error(`端口 ${port} 已被占用；请用 --port 指定空闲端口`);
  }
  const child = spawn(process.execPath, ['server/index.js', '--dev'], {
    cwd: projectRoot,
    env: { ...process.env, PORT: String(port), OFFICE_HOST: '127.0.0.1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', () => {});
  child.stderr.on('data', () => {});
  await waitFor(async () => (await fetch(baseUrl)).status > 0, 30000);
  return child;
}

function findChrome() {
  if (process.env.CHROME_BIN) return process.env.CHROME_BIN;
  const candidates = [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium', '/usr/bin/chromium-browser',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  ];
  return candidates.find(candidate => existsSync(candidate)) ?? '';
}

async function launchChrome(debugPort) {
  const chrome = findChrome();
  if (!chrome) throw new Error('Chrome not found; set CHROME_BIN');
  const profile = await mkdtemp(path.join(tmpdir(), 'f11-sdk-events-'));
  const child = spawn(chrome, [
    '--headless=new',
    `--remote-debugging-port=${debugPort}`,
    `--user-data-dir=${profile}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-background-networking',
    '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding',
    '--ignore-gpu-blocklist',
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
    '--window-size=1280,800',
    'about:blank',
  ], { stdio: ['ignore', 'ignore', 'ignore'] });
  await waitFor(async () => (await fetch(`http://127.0.0.1:${debugPort}/json/version`)).ok, 30000);
  return { child, profile };
}

async function createPage(debugPort) {
  const response = await fetch(`http://127.0.0.1:${debugPort}/json/new?about:blank`, { method: 'PUT' });
  if (!response.ok) throw new Error(`cannot create tab: ${response.status}`);
  return response.json();
}

class Cdp {
  constructor(url) {
    this.url = url;
    this.id = 0;
    this.pending = new Map();
    this.listeners = new Map();
  }
  async connect() {
    this.ws = new WebSocket(this.url);
    await new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve, { once: true });
      this.ws.addEventListener('error', reject, { once: true });
    });
    this.ws.addEventListener('message', event => {
      const message = JSON.parse(event.data);
      if (message.id) {
        const entry = this.pending.get(message.id);
        if (!entry) return;
        this.pending.delete(message.id);
        if (message.error) entry.reject(new Error(`${message.error.message} (${message.error.code})`));
        else entry.resolve(message.result);
        return;
      }
      for (const listener of this.listeners.get(message.method) ?? []) listener(message.params);
    });
  }
  on(method, listener) {
    if (!this.listeners.has(method)) this.listeners.set(method, []);
    this.listeners.get(method).push(listener);
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  close() { this.ws?.close(); }
}

async function main() {
  const server = await startServer();
  const debugPort = 9300 + Math.floor(Math.random() * 500);
  const { child: chrome, profile } = await launchChrome(debugPort);
  let cdp;
  let peer = null;
  try {
    const page = await createPage(debugPort);
    cdp = new Cdp(page.webSocketDebuggerUrl);
    await cdp.connect();
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');

    const evaluate = async (expression, awaitPromise = false) => {
      const result = await cdp.send('Runtime.evaluate', {
        expression, awaitPromise, returnByValue: true, userGesture: true,
      });
      if (result.exceptionDetails) {
        throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
      }
      return result.result.value;
    };

    const loaded = new Promise(resolve => cdp.on('Page.loadEventFired', resolve));
    await cdp.send('Page.navigate', { url: baseUrl });
    await loaded;

    await evaluate(`(async () => {
      const { createSpace } = await import('/src/sdk/createSpace.js');
      // 清掉页面自带的隐藏入口标记，避免生成 UI 后出现重复 id，
      // 也让 document.querySelector 只能命中本次嵌入的实例。
      document.querySelector('#entry')?.remove();
      document.querySelector('#office')?.remove();
      const mount = document.createElement('div');
      mount.style.cssText = 'position:fixed;inset:0;z-index:9999';
      document.body.append(mount);
      const api = createSpace(mount, { name: 'EventsA' });
      const events = { ready: 0, join: 0, peers: 0, interact: 0, sceneChange: 0, status: 0, error: 0 };
      const statusTexts = [];
      const peerPayloads = [];
      for (const type of Object.keys(events)) {
        api.on(type, payload => {
          events[type] += 1;
          if (type === 'status') statusTexts.push(payload.text);
          if (type === 'peers') peerPayloads.push(payload);
        });
      }
      window.__sdkHost = { api, events, statusTexts, peerPayloads, mount };
      return true;
    })()`, true);

    await waitFor(() => evaluate('window.__sdkHost.events.ready === 1 && window.__sdkHost.events.join === 1'), 20000);
    const joined = await evaluate(`({
      state: window.__sdkHost.api.getState(),
      events: { ...window.__sdkHost.events },
      statusTexts: [...window.__sdkHost.statusTexts],
      peerPayloads: window.__sdkHost.peerPayloads.map(payload => payload.peers.map(peer => peer.name)),
    })`);
    const peersAfterJoin = joined.events.peers;

    // 第二个客户端加入同一房间：A 的在线列表变化。
    peer = await new Client(baseUrl).join('office', { name: 'EventsB', sceneId: 'office' });
    await waitFor(async () => {
      const events = await evaluate('window.__sdkHost.events.peers');
      return events >= peersAfterJoin + 1;
    }, 15000);
    const withPeer = await evaluate(`({
      state: window.__sdkHost.api.getState(),
      events: { ...window.__sdkHost.events },
      peerPayloads: window.__sdkHost.peerPayloads.map(payload => payload.peers.map(peer => peer.name)),
    })`);

    // 在线互动：依赖服务端广播回显，A 只应收到一条 interact 事件。
    await evaluate('window.__f11Debug.teleport(4.7, 5.4)');
    await sleep(120);
    await evaluate("window.__f11Debug.interact('lights')");
    await waitFor(() => evaluate('window.__sdkHost.events.interact === 1'), 10000);
    await sleep(300);
    const afterInteract = await evaluate(`({
      events: { ...window.__sdkHost.events },
      interactStates: window.__f11Debug.debug().interactStates,
    })`);

    // 在线切换场景：走场景按钮 → 服务端 ack → loadScene 只派发一次 sceneChange。
    await evaluate("document.querySelector('#scene-rooftop').click()");
    await waitFor(() => evaluate("window.__f11Debug.debug().sceneId === 'rooftop' && !window.__f11Debug.debug().sceneSwitching"), 15000);
    await sleep(300);
    const afterScene = await evaluate(`({
      state: window.__sdkHost.api.getState(),
      events: { ...window.__sdkHost.events },
      statusTexts: [...window.__sdkHost.statusTexts],
    })`);

    // destroy 后不再有任何回调。
    const eventsBeforeDestroy = afterScene.events;
    const destroyed = await evaluate('window.__sdkHost.api.destroy()');
    const destroyedAgain = await evaluate('window.__sdkHost.api.destroy()');
    await sleep(500);
    const afterDestroy = await evaluate(`({
      events: { ...window.__sdkHost.events },
      state: window.__sdkHost.api.getState(),
      internals: Object.keys(window).filter(key => key.startsWith('__f11')),
    })`);

    const statusUnique = afterScene.statusTexts.every((text, index) =>
      index === 0 || text !== afterScene.statusTexts[index - 1]);
    const eventsStopped = JSON.stringify(afterDestroy.events) === JSON.stringify(eventsBeforeDestroy);
    const report = {
      url: baseUrl,
      joined,
      withPeer,
      afterInteract,
      afterScene,
      afterDestroy,
      checks: {
        readyOnce: afterScene.events.ready === 1,
        joinOnce: afterScene.events.join === 1,
        peersGrewWithSecondClient: withPeer.events.peers >= peersAfterJoin + 1,
        peersPayloadSeen: withPeer.peerPayloads.some(list => list.includes('EventsB')),
        interactOnce: afterScene.events.interact === 1,
        sceneChangeOnce: afterScene.events.sceneChange === 1,
        statusUnique,
        noErrors: afterScene.events.error === 0,
        destroyReturnsTrueThenFalse: destroyed === true && destroyedAgain === false,
        stateDestroyed: afterDestroy.state.destroyed === true,
        noDebugNamespace: afterDestroy.internals.length === 0,
        eventsStopped,
      },
    };
    console.log(JSON.stringify(report, null, 2));
    if (reportPath) await writeFile(reportPath, JSON.stringify(report, null, 2));

    const ok = Object.values(report.checks).every(Boolean);
    if (!ok) {
      console.error('\nFAIL: 联机事件检查未通过');
      process.exitCode = 1;
    } else {
      console.error('\nOK: ready/join/peers/interact/sceneChange/status 事件与 destroy 语义正确');
    }
  } finally {
    try { await peer?.leave(); } catch { /* 已断开 */ }
    cdp?.close();
    chrome?.kill('SIGKILL');
    server.kill('SIGKILL');
    await rm(profile, { recursive: true, force: true }).catch(() => {});
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});