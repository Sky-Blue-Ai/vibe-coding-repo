#!/usr/bin/env node
// C4 浏览器端到端检查（真实页面 + 真实 Colyseus）：
//   1. 1F 状态栏楼层徽标 = 1F；光标悬停电梯显示「乘电梯去 2F」；
//   2. 距离 > 2m 时真实点击电梯不切换、提示「请走近一些」；走近后乘电梯
//      联机走 switch-scene，loading + ack；
//   3. A 到 2F 后与 1F 的 B 互不可见；B 点「2F」按钮上来后互见；
//   4. 2F 灯开关只影响 2F 场景状态，1F 缓存不受影响；
//   5. 2F 电梯下行回 1F；单机页点「2F」/电梯都走本地切换，无 loading。
//
// 用法：node scripts/headless-floors.mjs --port 5214 \
//   --report /tmp/c4-browser.json --screenshot /tmp/c4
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
const port = Number(option('--port', 5214));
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
  const profile = await mkdtemp(path.join(tmpdir(), 'f11-c4-chrome-'));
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

async function waitDebug(page, predicate, timeout = 10000, interval = 25) {
  return waitFor(async () => {
    const debug = await debugOf(page);
    return debug && predicate(debug) ? debug : false;
  }, timeout, interval);
}

async function clickScene(page, id) {
  return page.evaluate(`(() => {
    const button = document.querySelector('#scene-${id}');
    button.click();
    const debug = window.__f11Debug?.debug();
    return {
      disabled: button.disabled,
      busy: button.getAttribute('aria-busy'),
      loadingClass: button.classList.contains('is-loading'),
      noticeHidden: document.querySelector('#scene-notice').hidden,
      notice: document.querySelector('#scene-notice').textContent,
      switching: debug.sceneSwitching,
      sceneId: debug.sceneId,
      floorLabel: document.querySelector('#floor-badge').textContent,
    };
  })()`);
}

// 把玩家放到电梯前，转向电梯，并把电梯中心投影为屏幕坐标。
async function aimElevator(page, [x, z], look) {
  await page.evaluate(`window.__f11Debug?.teleport(${x}, ${z})`);
  await sleep(80);
  return page.evaluate(`(() => {
    const [ex, ez] = window.__f11Debug?.elevatorCenter();
    window.__f11Debug?.lookAt(ex, ez);
    const point = window.__f11Debug?.project(ex, 1.3, ez);
    return { center: [ex, ez], point };
  })()`);
}

async function hoverElevator(page, [x, z], look) {
  const info = await aimElevator(page, [x, z], look);
  const hover = await page.evaluate(`(() => {
    const canvas = document.querySelector('#scene > canvas');
    const { x, y } = ${JSON.stringify(info.point)};
    canvas.dispatchEvent(new PointerEvent('pointermove', {
      pointerType: 'mouse', clientX: x, clientY: y, buttons: 0, bubbles: true,
    }));
    const hint = document.querySelector('#elevator-hint');
    return {
      point: [x, y],
      hintHidden: hint.hidden,
      hint: hint.textContent,
      canElevator: canvas.classList.contains('can-elevator'),
      aim: window.__f11Debug?.aimAt(x, y),
    };
  })()`);
  return { ...info, ...hover };
}

// 真实鼠标点击：CDP Input 生成可信的 pointerdown / pointerup，
// 走 canvas 上完整的 aim() → activate() 路径（而不是调试入口）。
async function clickElevator(page, [x, z]) {
  const info = await aimElevator(page, [x, z]);
  const { x: px, y: py } = info.point;
  // 真实输入需要页面处于前台；后台标签页的 rAF 也会被节流。
  await page.cdp.send('Page.bringToFront');
  await page.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: px, y: py });
  await sleep(80);
  const hover = await page.evaluate(`(() => {
    const hint = document.querySelector('#elevator-hint');
    const canvas = document.querySelector('#scene > canvas');
    return {
      hintHidden: hint.hidden,
      hint: hint.textContent,
      canElevator: canvas.classList.contains('can-elevator'),
      canSit: canvas.classList.contains('can-sit'),
      aim: window.__f11Debug?.aimAt(${px}, ${py}),
    };
  })()`);
  await page.cdp.send('Input.dispatchMouseEvent', {
    type: 'mousePressed', x: px, y: py, button: 'left', buttons: 1, clickCount: 1,
  });
  await page.cdp.send('Input.dispatchMouseEvent', {
    type: 'mouseReleased', x: px, y: py, button: 'left', buttons: 0, clickCount: 1,
  });
  await sleep(150);
  const debug = await debugOf(page);
  return {
    center: info.center,
    point: info.point,
    hover,
    sceneId: debug.sceneId,
    switching: debug.sceneSwitching,
    notice: debug.notice,
  };
}

async function rideElevator(page) {
  return page.evaluate(`(() => {
    window.__f11Debug?.rideElevator();
    const debug = window.__f11Debug?.debug();
    return {
      sceneId: debug.sceneId,
      switching: debug.sceneSwitching,
      floorLabel: document.querySelector('#floor-badge').textContent,
      buttonsDisabled: [...document.querySelectorAll('.scene-tools button')].every(button => button.disabled),
    };
  })()`);
}

async function floorBadge(page) {
  return page.evaluate(`document.querySelector('#floor-badge').textContent`);
}

async function statusText(page) {
  return page.evaluate(`document.querySelector('#location').textContent`);
}

async function screenshot(page, file) {
  // 后台标签页的 rAF 可能被节流；截图前切到前台，让画面至少推进一帧。
  await page.cdp.send('Page.bringToFront');
  await sleep(350);
  await page.cdp.send('Emulation.setDeviceMetricsOverride', {
    width: 1280, height: 800, deviceScaleFactor: 1, mobile: false,
  });
  const shot = await page.cdp.send('Page.captureScreenshot', { format: 'png' });
  await writeFile(file, Buffer.from(shot.data, 'base64'));
}

async function main() {
  await assertPortFree(port);
  await assertPortFree(port + 1);
  const server = await launchServer();
  const debugPort = 9810 + Math.floor(Math.random() * 80);
  const chrome = await launchChrome(debugPort);
  const pages = [];
  const report = { url: appUrl, online: {}, elevator: {}, floor2: {}, solo: {} };
  try {
    const a = await openVisitorPage(debugPort, 'C4 页面探针 A');
    const b = await openVisitorPage(debugPort, 'C4 页面探针 B');
    pages.push(a, b);

    const bothOffice = await Promise.all([
      waitDebug(a, d => d.sceneId === 'office' && d.peers === 1),
      waitDebug(b, d => d.sceneId === 'office' && d.peers === 1),
    ]);
    assert(await floorBadge(a) === '1F', 'A should start on 1F');
    report.online.initial = { a: bothOffice[0], b: bothOffice[1], badge: await floorBadge(a) };

    // 距离 > 2m：在出生点把电梯投影成屏幕坐标后真实点击。
    // aim() 应返回带 near:false 的电梯命中，pointerup 不再落到地面寻路，
    // 而是提示「请走近一些」且不切换场景；远距悬停也不显示楼层提示。
    const spawn = bothOffice[0].position;
    const farClick = await clickElevator(a, spawn);
    const farAim = farClick.hover.aim;
    assert(farAim?.hit?.kind === 'interact' && farAim.hit.action === 'elevator',
      `far elevator click must aim the elevator, got ${JSON.stringify(farAim)}`);
    assert(farAim.hit.near === false, `far elevator hit must carry near:false, got ${JSON.stringify(farAim.hit)}`);
    assert(farClick.hover.hintHidden === true, 'far elevator hover must not show the floor hint');
    assert(farClick.hover.canElevator === false, 'far elevator hover must not show the elevator cursor');
    assert(farClick.sceneId === 'office', `far elevator click must not switch, got ${farClick.sceneId}`);
    assert(farClick.switching === false, 'far elevator click must not enter the switching state');
    assert(farClick.notice.text === '电梯 · 请走近一些',
      `far elevator click should hint to walk closer, got ${JSON.stringify(farClick.notice)}`);
    report.elevator.far = { ...farClick, status: await statusText(a) };

    // 走近 1F 电梯：悬停提示「乘电梯去 2F」，射线命中 elevator。
    const oneF = await hoverElevator(a, [5.5, 4.35]);
    assert(oneF.aim?.hit?.kind === 'interact', `elevator must be aimable, got ${JSON.stringify(oneF.aim)}`);
    assert(oneF.aim.hit.action === 'elevator', 'aim action must be elevator');
    assert(oneF.hintHidden === false, 'elevator hover hint must be visible');
    assert(oneF.hint.includes('2F'), `hint should mention 2F, got "${oneF.hint}"`);
    assert(oneF.canElevator === true, 'canvas must expose the elevator cursor class');
    report.elevator.hover1F = oneF;
    if (screenshotPrefix) await screenshot(a, `${screenshotPrefix}-1f-elevator.png`);

    // 联机乘电梯上 2F：同步进入 loading，ack 后场景/徽标更新，与 B 隔离。
    const rideUp = await rideElevator(a);
    assert(rideUp.switching === true, 'online elevator must enter the switching state synchronously');
    assert(rideUp.buttonsDisabled === true, 'scene buttons must be disabled while the elevator switch is in flight');
    const aUp = await waitDebug(a, d => d.sceneId === 'office-2f' && !d.sceneSwitching, 15000);
    assert(aUp.peers === 0, `A should be alone on 2F, got ${aUp.peers}`);
    assert(await floorBadge(a) === '2F', 'floor badge must show 2F after the ride');
    const bAlone = await waitDebug(b, d => d.sceneId === 'office' && d.peers === 0, 10000);
    report.online.afterAUp = { a: aUp, b: bAlone, badge: await floorBadge(a) };

    // B 点「2F」按钮上来：loading 后同层互见。
    const bClick = await clickScene(b, 'office-2f');
    assert(bClick.disabled === true && bClick.busy === 'true', '2F button must show loading while switching');
    assert(bClick.notice.includes('2F'), `switching notice should mention 2F, got "${bClick.notice}"`);
    const bUp = await waitDebug(b, d => d.sceneId === 'office-2f' && !d.sceneSwitching && d.peers === 1, 15000);
    const aSeesB = await waitDebug(a, d => d.peers === 1, 10000);
    assert(await floorBadge(b) === '2F', 'B floor badge must show 2F');
    report.online.reunited2F = { a: aSeesB, b: bUp };
    if (screenshotPrefix) await screenshot(a, `${screenshotPrefix}-2f.png`);

    // 2F 灯只影响 2F；1F 缓存保持默认打开。
    await b.evaluate(`window.__f11Debug?.teleport(-1.6, -1.4)`);
    await sleep(120);
    await b.evaluate(`window.__f11Debug?.interact('lights')`);
    const bLight = await waitDebug(b, d => d.interactStates['office-2f'].lights === false);
    const aLight = await waitDebug(a, d => d.interactStates['office-2f'].lights === false);
    // 直接读泛化状态表：2F 只声明 lights，不应出现 screen 键或旧别名。
    assert(bLight.interact.lights === false, 'B 2F lights should be off');
    assert(bLight.interact.screen === undefined, '2F must not expose a screen state');
    assert(bLight.interactStates['office-2f'].screenLowered === undefined,
      '2F must not fabricate a screenLowered alias');
    assert(aLight.interactStates.office.lights === true, 'A 1F light cache must stay on');
    report.floor2.lights = { floor2: bLight.interactStates['office-2f'], office: aLight.interactStates.office };

    // A 乘 2F 电梯下行：回到 1F，B 留在 2F；两人互不可见。
    const twoF = await hoverElevator(a, [6.2, 4.45]);
    assert(twoF.hint.includes('1F'), `2F elevator hint should mention 1F, got "${twoF.hint}"`);
    report.elevator.hover2F = twoF;
    if (screenshotPrefix) await screenshot(a, `${screenshotPrefix}-2f-elevator.png`);
    const rideDown = await rideElevator(a);
    assert(rideDown.switching === true, 'elevator down must also use the online switching path');
    const aDown = await waitDebug(a, d => d.sceneId === 'office' && !d.sceneSwitching, 15000);
    assert(await floorBadge(a) === '1F', 'floor badge must return to 1F');
    const bAlone2F = await waitDebug(b, d => d.peers === 0, 10000);
    report.online.afterADown = { a: aDown, b: bAlone2F, badge: await floorBadge(a) };

    // 单机页：按钮与电梯都是本地切换，不出现联机 loading / 提示。
    const solo = await openVisitorPage(debugPort, 'C4 单机探针', { online: false });
    pages.push(solo);
    const soloClick = await clickScene(solo, 'office-2f');
    assert(soloClick.disabled === false, 'single-player 2F button must stay enabled');
    assert(soloClick.noticeHidden === true, 'single-player 2F switch must not show a network notice');
    assert(soloClick.sceneId === 'office-2f', 'single-player 2F switch should be immediate');
    assert(await floorBadge(solo) === '2F', 'single-player floor badge must show 2F');
    if (screenshotPrefix) await screenshot(solo, `${screenshotPrefix}-solo-2f.png`);

    const soloElevator = await hoverElevator(solo, [6.2, 4.45]);
    assert(soloElevator.hint.includes('1F'), 'single-player 2F elevator hint should mention 1F');
    const soloRide = await rideElevator(solo);
    assert(soloRide.switching === false, 'single-player elevator must not enter online loading');
    assert(soloRide.sceneId === 'office', 'single-player elevator should switch locally');
    assert(await floorBadge(solo) === '1F', 'single-player floor badge must return to 1F');
    report.solo = { click: soloClick, elevator: soloRide, hover: soloElevator };

    console.log(JSON.stringify(report, null, 2));
    if (reportPath) await writeFile(reportPath, JSON.stringify(report, null, 2));
    console.error('\nOK: 1F/2F 楼层徽标、电梯 2m 交互与联机 switch-scene、跨楼层隔离、2F 灯状态与单机切换全部通过');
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