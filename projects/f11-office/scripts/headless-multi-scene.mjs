#!/usr/bin/env node
// C3 浏览器端到端检查（真实页面 + 真实 Colyseus）：
//   1. A 在办公室、B 一开始也在办公室（peers=1）；
//   2. B 点「天台」按钮 → 等待 ack 期间按钮 disabled / aria-busy / 提示 loading；
//      确认后 B 场景变为天台，A/B 的 peers 都变 0（互不可见）；
//   3. A 在办公室关灯，B 在天台不受影响；B 切回办公室后从服务端快照看到灯已关；
//   4. A 切到天台：双方 peers=1（同场景互见），天台灯状态仍是默认打开；
//   5. 单机页点击「天台」仍是本地切换，不出现 loading / 联机提示。
//
// 用法：node scripts/headless-multi-scene.mjs --port 5216 \
//   --report /tmp/c3-browser.json --screenshot /tmp/c3
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import net from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const option = (name, fallback) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : fallback;
};
const port = Number(option('--port', 5216));
const reportPath = option('--report', '');
const screenshotPrefix = option('--screenshot', '');
const appUrl = `http://127.0.0.1:${port}/`;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function findChrome() {
  if (process.env.CHROME_BIN) return process.env.CHROME_BIN;
  return [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium', '/usr/bin/chromium-browser',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  ].find(candidate => existsSync(candidate)) ?? '';
}

async function waitFor(check, timeout = 30000, interval = 100) {
  const start = Date.now();
  for (;;) {
    const value = await check().catch(() => false);
    if (value) return value;
    if (Date.now() - start > timeout) throw new Error('timed out waiting for condition');
    await sleep(interval);
  }
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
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

async function launchServer() {
  const child = spawn(process.execPath, ['server/index.js', '--dev'], {
    cwd: projectRoot,
    env: { ...process.env, PORT: String(port), OFFICE_HOST: '127.0.0.1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', () => {});
  child.stderr.on('data', () => {});
  await waitFor(async () => (await fetch(appUrl)).ok, 30000);
  await waitFor(async () => (await (await fetch(appUrl)).text()).includes('visitor-form'), 30000);
  return child;
}

async function launchChrome(debugPort) {
  const chrome = findChrome();
  if (!chrome) throw new Error('Chrome not found; set CHROME_BIN');
  const profile = await mkdtemp(path.join(tmpdir(), 'f11-c3-chrome-'));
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

function makeEvaluator(cdp) {
  return async function evaluate(expression, awaitPromise = false) {
    const result = await cdp.send('Runtime.evaluate', {
      expression, awaitPromise, returnByValue: true, userGesture: true,
    });
    if (result.exceptionDetails) {
      throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    }
    return result.result.value;
  };
}

async function submitName(evaluate, name) {
  await evaluate(`(() => {
    const input = document.querySelector('#visitor-name');
    input.value = ${JSON.stringify(name)};
    input.dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector('#visitor-form').requestSubmit();
    return true;
  })()`);
}

async function openVisitorPage(debugPort, name, { online = true } = {}) {
  const page = await createPage(debugPort);
  const cdp = new Cdp(page.webSocketDebuggerUrl);
  await cdp.connect();
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  const evaluate = makeEvaluator(cdp);
  if (!online) {
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
      source: `window.F11_OFFICE_SERVER = 'ws://127.0.0.1:1';`,
    });
  }
  const loaded = new Promise(resolve => cdp.on('Page.loadEventFired', resolve));
  await cdp.send('Page.navigate', { url: appUrl });
  await loaded;
  await submitName(evaluate, name);
  await waitFor(() => evaluate(`typeof window.__f11Debug?.debug === 'function'`), 30000);
  if (online) {
    await waitFor(() => evaluate(`document.querySelector('#room-status').textContent.includes('人在线')`), 15000);
  } else {
    await waitFor(() => evaluate(`document.querySelector('#room-status').textContent.includes('单人模式')`), 15000);
  }
  return { cdp, evaluate };
}

async function debugOf(page) {
  return page.evaluate('window.__f11Debug?.debug ? window.__f11Debug?.debug() : null');
}

async function waitDebug(page, predicate, timeout = 6000, interval = 25) {
  return waitFor(async () => {
    const debug = await debugOf(page);
    return debug && predicate(debug) ? debug : false;
  }, timeout, interval);
}

// 点击场景按钮并同步读取点击瞬间的 loading 状态（消息处理在下一个任务才发生）。
// 同时在同一个同步任务里探测本地输入门控：切换按钮已把 sceneSwitching 置为 true，
// 此时互动 / 寻路都不应改变本地状态（否则会在 ack 前先乐观修改再被快照校正）。
async function clickScene(page, id) {
  return page.evaluate(`(() => {
    const button = document.querySelector('#scene-${id}');
    button.click();
    const debug = window.__f11Debug?.debug();
    const zone = document.querySelector('#go-reception');
    let interactBlocked = null, goToBlocked = null;
    if (debug.sceneSwitching) {
      // 直接比较泛化状态表里的 lights；天台没有该键时两边都是 undefined，
      // 仍然能验证「互动入口被切换窗口门控」。
      const lights = debug.interact.lights;
      interactBlocked = window.__f11Debug?.interact('lights').lights === lights;
      goToBlocked = window.__f11Debug?.goTo(debug.position[0], debug.position[1]) === false;
    }
    return {
      disabled: button.disabled,
      busy: button.getAttribute('aria-busy'),
      loadingClass: button.classList.contains('is-loading'),
      noticeHidden: document.querySelector('#scene-notice').hidden,
      notice: document.querySelector('#scene-notice').textContent,
      switching: debug.sceneSwitching,
      zoneDisabled: Boolean(zone?.disabled),
      interactBlocked,
      goToBlocked,
    };
  })()`);
}

async function screenshot(page, file) {
  await page.cdp.send('Emulation.setDeviceMetricsOverride', {
    width: 1280, height: 800, deviceScaleFactor: 1, mobile: false,
  });
  const shot = await page.cdp.send('Page.captureScreenshot', { format: 'png' });
  await writeFile(file, Buffer.from(shot.data, 'base64'));
}

async function main() {
  await assertPortFree(port);
  const server = await launchServer();
  const debugPort = 9800 + Math.floor(Math.random() * 100);
  const chrome = await launchChrome(debugPort);
  const pages = [];
  const report = { url: appUrl, online: {}, loading: {}, sceneStates: {}, solo: {} };
  try {
    const a = await openVisitorPage(debugPort, 'C3 页面探针 A');
    const b = await openVisitorPage(debugPort, 'C3 页面探针 B');
    pages.push(a, b);

    // 两个页面都在办公室：各自看到 1 个 peer。
    const bothOffice = await Promise.all([
      waitDebug(a, d => d.sceneId === 'office' && d.peers === 1),
      waitDebug(b, d => d.sceneId === 'office' && d.peers === 1),
    ]);
    report.online.initial = { a: bothOffice[0], b: bothOffice[1] };

    // ── B 在线切到天台：点击瞬间应有 loading，ack 后互不可见 ─────
    report.loading.bToRooftop = await clickScene(b, 'rooftop');
    assert(report.loading.bToRooftop.disabled === true, 'scene buttons must be disabled while switching');
    assert(report.loading.bToRooftop.busy === 'true', 'target button must expose aria-busy');
    assert(report.loading.bToRooftop.loadingClass === true, 'target button must show loading class');
    assert(report.loading.bToRooftop.noticeHidden === false
      && report.loading.bToRooftop.notice.includes('天台'), 'switching notice must be visible');
    // 切换窗口内：区域快捷入口禁用，互动 / 寻路被 gate（同步读取，ack 尚未到达）。
    assert(report.loading.bToRooftop.switching === true, 'B must enter switching state synchronously');
    assert(report.loading.bToRooftop.zoneDisabled === true, 'zone jump must be disabled while switching');
    assert(report.loading.bToRooftop.interactBlocked === true, 'interact must be gated while switching');
    assert(report.loading.bToRooftop.goToBlocked === true, 'pathfinding input must be gated while switching');

    const bRoof = await waitDebug(b, d => d.sceneId === 'rooftop' && !d.sceneSwitching, 10000);
    assert(bRoof.peers === 0, `B should see no peers in rooftop, got ${bRoof.peers}`);
    const aAlone = await waitDebug(a, d => d.sceneId === 'office' && d.peers === 0, 10000);
    report.online.split = { a: aAlone, b: bRoof };

    // ── A 在办公室关灯，B 在天台不受影响 ───────────────────────
    await a.evaluate(`window.__f11Debug?.teleport(4.7, 5.4)`);
    await sleep(120);
    await a.evaluate(`window.__f11Debug?.interact('lights')`);
    const aLightsOff = await waitDebug(a,
      d => d.interactStates.office.lights === false && d.interact.lights === false);
    const bRooftopUntouched = await debugOf(b);
    assert(bRooftopUntouched.sceneId === 'rooftop', 'B must stay in rooftop');
    // 天台没有 state 物件：不产生 lights 键，也不伪造 lightsOn 别名。
    assert(Object.keys(bRooftopUntouched.interactStates.rooftop).length === 0,
      'office light change must not create rooftop state');
    report.sceneStates.officeLightsOff = aLightsOff.interactStates;
    report.sceneStates.rooftopWhileAOff = bRooftopUntouched.interactStates;

    // ── A 切到天台：与 B 同场景互见，天台灯仍是默认打开 ─────────
    report.loading.aToRooftop = await clickScene(a, 'rooftop');
    assert(report.loading.aToRooftop.disabled === true, 'A must disable buttons while switching');
    assert(report.loading.aToRooftop.zoneDisabled === true, 'A zone jump must be disabled while switching');
    assert(report.loading.aToRooftop.interactBlocked === true, 'A interact must be gated while switching');
    assert(report.loading.aToRooftop.goToBlocked === true, 'A pathfinding input must be gated while switching');
    const aRoof = await waitDebug(a, d => d.sceneId === 'rooftop' && !d.sceneSwitching && d.peers === 1, 10000);
    // 天台没有 state 物件：状态表为空，不因办公室关灯而派生任何状态。
    assert(Object.keys(aRoof.interact).length === 0, 'rooftop has no state objects');
    assert(aRoof.interactStates.office.lights === false, 'office cache must remain off');
    const bSeesA = await waitDebug(b, d => d.peers === 1, 10000);
    report.online.reunited = { a: aRoof, b: bSeesA };

    if (screenshotPrefix) {
      await screenshot(a, `${screenshotPrefix}-a.png`);
      await screenshot(b, `${screenshotPrefix}-b.png`);
      report.screenshots = [`${screenshotPrefix}-a.png`, `${screenshotPrefix}-b.png`];
    }

    // ── B 切回办公室：从服务端快照看到灯已关，A 变为独自在天台 ──
    await sleep(900);
    report.loading.bToOffice = await clickScene(b, 'office');
    assert(report.loading.bToOffice.disabled === true, 'B must disable buttons while switching back');
    assert(report.loading.bToOffice.interactBlocked === true, 'B interact must stay gated while switching back');
    assert(report.loading.bToOffice.goToBlocked === true, 'B path input must stay gated while switching back');
    const bBackOffice = await waitDebug(b,
      d => d.sceneId === 'office' && !d.sceneSwitching && d.peers === 0, 10000);
    const bOfficeState = await waitDebug(b, d => d.interactStates.office.lights === false, 5000);
    assert(bBackOffice.interact.lights === false, 'B must restore the authoritative office lights');
    const aAloneAgain = await waitDebug(a, d => d.peers === 0, 10000);
    report.online.backToOffice = {
      debug: bBackOffice,
      interactStates: bOfficeState.interactStates,
      aPeers: aAloneAgain.peers,
    };

    // ── 单机页：本地切换，不出现联机 loading ───────────────────
    const solo = await openVisitorPage(debugPort, 'C3 单机探针', { online: false });
    pages.push(solo);
    const soloClick = await clickScene(solo, 'rooftop');
    assert(soloClick.disabled === false, 'single-player scene switch must stay local and enabled');
    assert(soloClick.noticeHidden === true, 'single-player switch must not show a network notice');
    const soloRoof = await waitDebug(solo, d => d.sceneId === 'rooftop', 5000);
    assert(soloRoof.peers === 0, 'single-player has no peers');
    report.solo = { click: soloClick, debug: soloRoof };

    console.log(JSON.stringify(report, null, 2));
    if (reportPath) await writeFile(reportPath, JSON.stringify(report, null, 2));
    console.error('\nOK: 浏览器端多场景隔离、在线切换 loading/ack、按场景互动状态与单机切换全部通过');
  } finally {
    for (const page of pages) page.cdp.close();
    chrome.child.kill('SIGKILL');
    server.kill('SIGKILL');
    await rm(chrome.profile, { recursive: true, force: true }).catch(() => {});
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});