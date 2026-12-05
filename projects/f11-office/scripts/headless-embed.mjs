#!/usr/bin/env node
// S2c iframe 宿主检查（本机 Chrome + CDP + 真实 Colyseus / Vite dev server）。
//
// 覆盖：
//   1. 同源 demo：ready 字段、join/peers/interact/sceneChange、setName/switchScene/
//      getState 响应、teleport 默认 not-authorized、幂等 id、畸形消息不崩溃；
//   2. 尺寸：宿主调整 iframe 后收到 resize 事件，canvas 跟随容器；
//   3. 销毁：destroy 命令后 debug 计数归零，后续命令不再有响应；
//   4. 跨域：非白名单 origin 收不到 ready/响应；带 ?origin= 后 ready/命令正常。
//   5. build:site 产物 + S5 客户演示页：ready、showroom sceneChange、setTheme、
//      switchScene、同源/跨域代码片段、390px 移动端单列布局。
//
// 用法：
//   node scripts/headless-embed.mjs
//   node scripts/headless-embed.mjs --port 5230 --report /tmp/f11-embed.json
//
// 与其它 headless-*.mjs 一样不属于 npm test：CI 没有 Chrome。
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, stat, writeFile, rm } from 'node:fs/promises';
import http from 'node:http';
import net from 'node:net';
import { tmpdir } from 'node:os';
import path, { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { buildVersion, configHash, sceneOrder } from '../src/layout.js';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const option = (name, fallback) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : fallback;
};
const port = Number(option('--port', 5230));
const reportPath = option('--report', '');
const baseUrl = `http://127.0.0.1:${port}`;

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function waitFor(check, timeout = 30000, interval = 150) {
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
  if (!(await portFree(port))) throw new Error(`端口 ${port} 已被占用；请用 --port 指定空闲端口`);
  const child = spawn(process.execPath, ['server/index.js', '--dev'], {
    cwd: projectRoot,
    env: { ...process.env, PORT: String(port), OFFICE_HOST: '127.0.0.1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', () => {});
  child.stderr.on('data', () => {});
  await waitFor(async () => (await fetch(`${baseUrl}/health`)).ok, 30000);
  await waitFor(async () => (await fetch(`${baseUrl}/embed.html`)).ok, 30000);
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
  const profile = await mkdtemp(path.join(tmpdir(), 'f11-embed-chrome-'));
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
    '--window-size=1280,900',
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

// 跨域宿主页：由第二个端口提供，iframe 指向 baseUrl。
const CROSS_HOST_HTML = `<!doctype html>
<html lang="zh-CN">
<head><meta charset="UTF-8"><title>跨域宿主</title></head>
<body style="margin:0;font-family:system-ui;background:#eef3ed">
<iframe id="frame" style="display:block;width:640px;height:360px;border:0"></iframe>
<script>
(function () {
  var params = new URLSearchParams(location.search);
  var frame = document.getElementById('frame');
  var embed = new URL('${baseUrl}/embed.html');
  embed.searchParams.set('embed', '1');
  embed.searchParams.set('space', 'f11-office');
  embed.searchParams.set('scene', 'office');
  if (params.get('allow') === '1') embed.searchParams.set('origin', location.origin);
  var target = embed.origin;
  window.__host = {
    ready: null,
    messages: [],
    responses: Object.create(null),
    target: target,
    send: function (message) { frame.contentWindow.postMessage(message, target); },
  };
  window.addEventListener('message', function (event) {
    if (event.source !== frame.contentWindow) return;
    if (event.origin !== target) return;
    var message = event.data;
    if (!message || typeof message !== 'object') return;
    window.__host.messages.push(message);
    if (message.type === 'f11:ready') {
      window.__host.ready = message;
      window.__host.send({ type: 'f11:init', protocol: 1, name: '跨域访客' });
    }
    if (message.type === 'f11:response') window.__host.responses[message.id] = message;
  });
  // 无论是否拿到 ready 都发一次探针：非白名单 origin 必须收不到任何响应。
  setTimeout(function () {
    window.__host.send({ type: 'f11:command', protocol: 1, id: 'probe', method: 'getState' });
  }, 900);
  frame.src = embed.href;
})();
</script>
</body></html>`;

// 直接托管 build:site 产物，验证 Pages 使用的 /vibe-coding-repo/ base 路径。
const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
};

async function startBuiltHost(hostPort) {
  if (!(await portFree(hostPort))) {
    throw new Error(`静态产物端口 ${hostPort} 已被占用；请换一个 --port`);
  }
  const publicRoot = resolve(projectRoot, '..', '..', 'public');
  const embedFile = resolve(publicRoot, 'projects', 'f11-office', 'embed.html');
  if (!existsSync(embedFile)) {
    throw new Error(`找不到 ${embedFile}；请先运行 npm run build:site`);
  }
  const server = http.createServer(async (request, response) => {
    try {
      const pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
      const prefix = '/vibe-coding-repo/';
      if (!pathname.startsWith(prefix)) {
        response.writeHead(404).end('not found');
        return;
      }
      const file = resolve(publicRoot, pathname.slice(prefix.length));
      if (file !== publicRoot && !file.startsWith(publicRoot + sep)) {
        response.writeHead(403).end('forbidden');
        return;
      }
      const info = await stat(file);
      if (!info.isFile()) {
        response.writeHead(404).end('not found');
        return;
      }
      response.writeHead(200, {
        'content-type': CONTENT_TYPES[extname(file)] ?? 'application/octet-stream',
        'cache-control': 'no-store',
      });
      response.end(await readFile(file));
    } catch {
      response.writeHead(404).end('not found');
    }
  });
  await new Promise((resolvePromise, reject) => {
    server.once('error', reject);
    server.listen(hostPort, '127.0.0.1', resolvePromise);
  });
  return server;
}

async function startCrossHost(hostPort) {
  if (!(await portFree(hostPort))) {
    throw new Error(`跨域宿主端口 ${hostPort} 已被占用；请换一个 --port`);
  }
  const server = http.createServer((_request, response) => {
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    response.end(CROSS_HOST_HTML);
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(hostPort, '127.0.0.1', resolve);
  });
  return server;
}

async function main() {
  // server/index.js --dev 的 Vite HMR websocket 占 port + 1；
  // 跨域宿主用 port + 2，预构建产物用 port + 3。
  const crossPort = port + 2;
  const builtPort = port + 3;
  const server = await startServer();
  let crossHost = null;
  let builtHost = null;
  let chrome = null;
  let profile = '';
  const results = [];
  const exceptions = [];
  let page;
  let cdp;

  const record = (name, detail = '') => {
    results.push({ name, ok: true, detail });
    console.log(`✔ ${name}${detail ? ` — ${detail}` : ''}`);
  };

  try {
    crossHost = await startCrossHost(crossPort);
    builtHost = await startBuiltHost(builtPort);
    const debugPort = 9900 + Math.floor(Math.random() * 80);
    const chromeInfo = await launchChrome(debugPort);
    chrome = chromeInfo.child;
    profile = chromeInfo.profile;
    page = await createPage(debugPort);
    cdp = new Cdp(page.webSocketDebuggerUrl);
    await cdp.connect();
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    cdp.on('Runtime.exceptionThrown', params => {
      exceptions.push(params.exceptionDetails?.exception?.description || params.exceptionDetails?.text || 'unknown');
    });

    const evaluate = async (expression, awaitPromise = false) => {
      const result = await cdp.send('Runtime.evaluate', {
        expression, awaitPromise, returnByValue: true, userGesture: true,
      });
      if (result.exceptionDetails) {
        throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
      }
      return result.result.value;
    };
    const navigate = async url => {
      const loaded = new Promise(resolve => cdp.on('Page.loadEventFired', resolve));
      await cdp.send('Page.navigate', { url });
      await loaded;
    };
    const responseFor = id => waitFor(async () => evaluate(
      `window.__embedDemo.responses[${JSON.stringify(id)}] || null`,
    ));
    const logHas = predicate => evaluate(
      `window.__embedDemo.log.some(entry => ${predicate})`,
    );

    // ── 1. 同源 demo ────────────────────────────────────────
    await navigate(`${baseUrl}/embed.html?test=1`);
    const ready = await waitFor(() => evaluate('window.__embedDemo && window.__embedDemo.ready || null'));
    assert.equal(ready.type, 'f11:ready');
    assert.equal(ready.protocol, 1);
    assert.equal(ready.version, buildVersion);
    assert.equal(ready.buildVersion, buildVersion);
    assert.equal(ready.configHash, configHash);
    assert.deepEqual(ready.scenes, sceneOrder);
    assert.ok(ready.capabilities.includes('teleport'));
    assert.equal(ready.scene.id, 'office');
    assert.equal(ready.space.id, 'f11-office');
    record('同源 ready：version / configHash / scenes / capabilities', `${ready.version} · ${ready.configHash}`);

    await waitFor(() => logHas(`entry.kind === 'event' && entry.event === 'join'`));
    await waitFor(() => logHas(`entry.kind === 'event' && entry.event === 'peers'`));
    record('收到 join / peers 事件');

    // init 是 demo 在 ready 后自动发送的；确认 iframe 也回了一条 init 事件。
    await waitFor(() => logHas(`entry.kind === 'event' && entry.event === 'init'`));
    record('f11:init 已应用并回显 init 事件');

    const nameId = await evaluate(`window.__embedDemo.command('setName', { name: '宿主改名' })`);
    const nameResponse = await responseFor(nameId);
    assert.equal(nameResponse.ok, true);
    assert.equal(nameResponse.result, '宿主改名');
    const nameStateId = await evaluate(`window.__embedDemo.command('getState')`);
    const nameState = await responseFor(nameStateId);
    assert.equal(nameState.ok, true);
    assert.equal(nameState.result.self.name, '宿主改名');
    record('setName / getState 返回可读响应', `self.name=${nameState.result.self.name}`);

    const switchId = await evaluate(`window.__embedDemo.command('switchScene', { sceneId: 'rooftop' })`);
    const switchResponse = await responseFor(switchId);
    assert.equal(switchResponse.ok, true);
    assert.equal(switchResponse.result.sceneId, 'rooftop');
    await waitFor(() => logHas(
      `entry.kind === 'event' && entry.event === 'sceneChange' && entry.payload && entry.payload.sceneId === 'rooftop'`,
    ));
    record('switchScene 响应 + sceneChange 事件');

    const teleportId = await evaluate(`window.__embedDemo.command('teleport', { sceneId: 'rooftop', x: 2.8, z: 2.7 })`);
    const teleportResponse = await responseFor(teleportId);
    assert.equal(teleportResponse.ok, false);
    assert.equal(teleportResponse.error.code, 'not-authorized');
    record('teleport 未经授权返回 not-authorized');

    // 畸形消息：无 id / 非对象 / 错误参数都不应崩溃；有 id 的错误参数要回 bad-args。
    await evaluate(`(() => {
      window.__embedDemo.send(null);
      window.__embedDemo.send('garbage');
      window.__embedDemo.send({ type: 'f11:command', method: 'getState' });
      window.__embedDemo.send({ type: 'f11:command', id: 'bad-args', method: 'setName', args: {} });
      return true;
    })()`);
    const badArgs = await responseFor('bad-args');
    assert.equal(badArgs.ok, false);
    assert.equal(badArgs.error.code, 'bad-args');
    const afterMalformedId = await evaluate(`window.__embedDemo.command('getState')`);
    const afterMalformed = await responseFor(afterMalformedId);
    assert.equal(afterMalformed.ok, true);
    record('畸形消息被忽略 / 返回 bad-args，连接仍可用');

    // 幂等 id：同一条 switchScene 连发两次，只执行一次、两份响应一致。
    // 服务端场景切换有 800ms 冷却，先等过上一次 rooftop 切换。
    await sleep(900);
    const officeChangesBefore = await evaluate(
      `window.__embedDemo.log.filter(entry => entry.kind === 'event' && entry.event === 'sceneChange' && entry.payload && entry.payload.sceneId === 'office').length`,
    );
    await evaluate(`(() => {
      const message = { type: 'f11:command', protocol: 1, id: 'dup-1', method: 'switchScene', args: { sceneId: 'office' } };
      window.__embedDemo.send(message);
      window.__embedDemo.send(message);
      return true;
    })()`);
    const duplicate = await responseFor('dup-1');
    assert.equal(duplicate.ok, true, `duplicate response: ${JSON.stringify(duplicate)}`);
    assert.equal(duplicate.result.sceneId, 'office');
    await sleep(350);
    const officeChangesAfter = await evaluate(
      `window.__embedDemo.log.filter(entry => entry.kind === 'event' && entry.event === 'sceneChange' && entry.payload && entry.payload.sceneId === 'office').length`,
    );
    assert.equal(officeChangesAfter - officeChangesBefore, 1, 'duplicate id must not execute twice');
    record('重复 id 只执行一次副作用');

    // interact：DEV 调试入口触发一次灯开关，事件必须被转发到宿主。
    const interactBefore = await evaluate(
      `window.__embedDemo.log.filter(entry => entry.kind === 'event' && entry.event === 'interact').length`,
    );
    // 服务端按 pose 判距离：先站到灯开关旁（DEV teleport），再触发互动。
    await evaluate(`window.__embedDemo.frame.contentWindow.__f11Debug.teleport(4.7, 5.4)`);
    await sleep(150);
    await evaluate(`window.__embedDemo.frame.contentWindow.__f11Debug.interact('lights')`);
    await waitFor(async () => (await evaluate(
      `window.__embedDemo.log.filter(entry => entry.kind === 'event' && entry.event === 'interact').length`,
    )) > interactBefore);
    record('interact 事件转发到宿主');

    // 尺寸：宿主改 iframe 尺寸后，iframe 收到 resize 事件且 canvas 跟随。
    const resizeBefore = await evaluate(
      `window.__embedDemo.log.filter(entry => entry.kind === 'event' && entry.event === 'resize').length`,
    );
    await evaluate(`window.__embedDemo.resize(480, 320)`);
    const resizeEntry = await waitFor(async () => evaluate(`(() => {
      const entries = window.__embedDemo.log.filter(entry => entry.kind === 'event' && entry.event === 'resize');
      return entries.length > ${resizeBefore} ? entries[entries.length - 1].payload : null;
    })()`));
    assert.equal(resizeEntry.width, 480);
    assert.ok(resizeEntry.height >= 300 && resizeEntry.height <= 320, `height=${resizeEntry.height}`);
    await waitFor(async () => {
      const width = await evaluate('window.__embedDemo.frame.contentWindow.document.querySelector("#scene canvas").clientWidth');
      return width === 480;
    });
    record('resize 通知父级且 canvas 跟随容器', `${resizeEntry.width}x${resizeEntry.height}`);

    // 销毁：响应先回来，然后监听 / ResizeObserver / SDK 订阅全部归零。
    const destroyId = await evaluate(`window.__embedDemo.command('destroy')`);
    const destroyResponse = await responseFor(destroyId);
    assert.equal(destroyResponse.ok, true);
    const debug = await evaluate('window.__embedDemo.frame.contentWindow.__f11Embed.debug()');
    assert.equal(debug.destroyed, true);
    assert.equal(debug.sdkListeners, 0);
    assert.equal(debug.pending, 0);
    assert.equal(debug.outbox, 0);
    assert.equal(debug.resizeObserving, false);
    assert.equal(debug.spaceDestroyed, true);
    const debugGone = await evaluate('window.__embedDemo.frame.contentWindow.__f11Debug === undefined');
    assert.equal(debugGone, true);
    await evaluate(`window.__embedDemo.send({ type: 'f11:command', protocol: 1, id: 'post-destroy', method: 'getState' })`);
    await sleep(500);
    assert.equal(await evaluate(`window.__embedDemo.responses['post-destroy'] || null`), null);
    assert.equal(await evaluate('window.__embedDemo.readyCount'), 1);
    record('destroy 后无残留监听，后续命令无响应');

    // ── 2. 跨域 origin 白名单 ───────────────────────────────
    const crossBase = `http://127.0.0.1:${crossPort}`;
    await navigate(`${crossBase}/?allow=0`);
    await sleep(1800);
    assert.equal(await evaluate('window.__host.ready'), null);
    assert.equal(await evaluate('Object.keys(window.__host.responses).length'), 0);
    assert.equal(await evaluate('window.__host.messages.length'), 0);
    record('非白名单 origin：ready / 命令响应全部被忽略');

    await navigate(`${crossBase}/?allow=1`);
    const crossReady = await waitFor(() => evaluate('window.__host.ready || null'));
    assert.equal(crossReady.type, 'f11:ready');
    assert.equal(crossReady.version, buildVersion);
    assert.equal(crossReady.configHash, configHash);
    await evaluate(`window.__host.send({ type: 'f11:command', protocol: 1, id: 'cross-1', method: 'getState' })`);
    const crossState = await waitFor(() => evaluate(`window.__host.responses['cross-1'] || null`));
    assert.equal(crossState.ok, true);
    assert.equal(crossState.result.sceneId, 'office');
    await evaluate(`(() => {
      window.__host.send(null);
      window.__host.send({ type: 'f11:command' });
      window.__host.send({ type: 'f11:command', protocol: 1, id: 'cross-2', method: 'setTheme', args: { palette: { accent: 'not-a-color' } } });
      return true;
    })()`);
    const crossBadTheme = await waitFor(() => evaluate(`window.__host.responses['cross-2'] || null`));
    assert.equal(crossBadTheme.ok, false);
    assert.equal(crossBadTheme.error.code, 'bad-theme');
    assert.equal(await evaluate(`window.__host.responses['cross-1'].ok`), true);
    record('白名单跨域宿主：ready / 命令 / bad-theme 错误码正常');

    // ── 3. build:site 产物（Pages 的 /vibe-coding-repo/ base）────────
    const builtUrl = `http://127.0.0.1:${builtPort}/vibe-coding-repo/projects/f11-office/embed.html?test=1`;
    await navigate(builtUrl);
    const builtReady = await waitFor(() => evaluate('window.__embedDemo && window.__embedDemo.ready || null'));
    assert.equal(builtReady.type, 'f11:ready');
    assert.equal(builtReady.version, buildVersion);
    assert.equal(builtReady.configHash, configHash);
    // 产物里没有 WS 服务，确认静态包在离线回退下仍可改名 / 切场景。
    const builtNameId = await evaluate(`window.__embedDemo.command('setName', { name: 'Pages访客' })`);
    const builtName = await responseFor(builtNameId);
    assert.equal(builtName.ok, true);
    assert.equal(builtName.result, 'Pages访客');
    const builtSwitchId = await evaluate(`window.__embedDemo.command('switchScene', { sceneId: 'rooftop' })`);
    const builtSwitch = await responseFor(builtSwitchId);
    assert.equal(builtSwitch.ok, true);
    assert.equal(builtSwitch.result.sceneId, 'rooftop');
    await waitFor(() => logHas(
      `entry.kind === 'event' && entry.event === 'sceneChange' && entry.payload && entry.payload.sceneId === 'rooftop'`,
    ));
    record('build:site 产物可直接打开并完成 setName / switchScene', builtUrl);

    // ── 4. S5 客户演示页 ─────────────────────────────────────
    const demoUrl = `http://127.0.0.1:${builtPort}/vibe-coding-repo/projects/f11-office/demo.html?test=1`;
    await navigate(demoUrl);
    const demoReady = await waitFor(() => evaluate('window.__f11Demo && window.__f11Demo.state.ready || null'));
    assert.equal(demoReady.type, 'f11:ready');
    await waitFor(() => evaluate(
      `window.__f11Demo.state.log.some(entry => entry.event === 'sceneChange' && entry.title.includes('展厅'))`,
    ));
    record('客户演示页：ready + 展厅 sceneChange', demoUrl);

    // 主题按钮走 setTheme 命令；日志同时出现 theme 与 response。
    await evaluate(`document.querySelectorAll('#demo-presets button')[1].click()`);
    await waitFor(() => evaluate(
      `window.__f11Demo.state.log.some(entry => entry.event === 'theme' && entry.title.includes('科技蓝'))`,
    ));
    await waitFor(() => evaluate(
      `window.__f11Demo.state.log.some(entry => entry.event === 'response' && entry.title.includes('setTheme') && entry.title.includes('ok'))`,
    ));
    assert.equal(await evaluate('window.__f11Demo.state.themeName'), '科技蓝');
    assert.equal(await evaluate('window.__f11Demo.state.theme.palette.accent'), '#2563eb');
    record('演示页：setTheme 换主题并写入事件日志');

    // 场景按钮走 switchScene 命令，sceneChange 进入日志。
    await evaluate(`(() => {
      const select = document.getElementById('demo-scene');
      select.value = 'rooftop';
      document.getElementById('demo-scene-apply').click();
      return true;
    })()`);
    await waitFor(() => evaluate(
      `window.__f11Demo.state.log.some(entry => entry.event === 'sceneChange' && entry.title.includes('天台'))`,
    ));
    record('演示页：switchScene 产生 sceneChange 日志');

    // 复制的接入代码：同源 / 跨域片段都包含 iframe 与 init。
    const sameCode = await evaluate('window.__f11Demo.code');
    assert.match(sameCode, /f11-mount/);
    assert.match(sameCode, /type: 'f11:init'/);
    await evaluate(`document.querySelector('[data-tab="cross"]').click()`);
    const crossCode = await evaluate('window.__f11Demo.code');
    assert.match(crossCode, /searchParams\.set\('origin', location\.origin\)/);
    record('演示页：同源 / 跨域接入代码可复制');

    // 移动端：390px 视口下布局收成一列，iframe 不溢出。
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 390, height: 844, deviceScaleFactor: 2, mobile: true,
    });
    await sleep(250);
    const mobile = await evaluate(`(() => {
      const layout = getComputedStyle(document.querySelector('.layout'));
      const frame = document.getElementById('demo-frame').getBoundingClientRect();
      return { columns: layout.gridTemplateColumns, width: frame.width, viewport: window.innerWidth };
    })()`);
    assert.equal(mobile.columns.split(' ').length, 1, `columns=${mobile.columns}`);
    assert.ok(mobile.width <= mobile.viewport, `iframe ${mobile.width} > viewport ${mobile.viewport}`);
    await cdp.send('Emulation.clearDeviceMetricsOverride');
    record('演示页：390px 移动端单列布局', `${Math.round(mobile.width)}px`);

    if (reportPath) {
      await writeFile(reportPath, JSON.stringify({
        ok: true,
        protocol: 1,
        buildVersion,
        configHash,
        sceneOrder,
        results,
        exceptions,
        generatedAt: new Date().toISOString(),
      }, null, 2));
    }
    console.log(`\n${results.length} 项通过${exceptions.length ? `（页面异常 ${exceptions.length} 条）` : ''}`);
    if (exceptions.length) console.log(exceptions.join('\n'));
  } finally {
    cdp?.close();
    chrome?.kill('SIGKILL');
    server.kill('SIGKILL');
    crossHost?.close();
    builtHost?.close();
    if (profile) await rm(profile, { recursive: true, force: true }).catch(() => {});
  }
}

main().catch(error => {
  console.error(`\n✖ ${error?.stack || error}`);
  process.exitCode = 1;
});