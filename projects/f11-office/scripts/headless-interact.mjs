#!/usr/bin/env node
// B4 浏览器双客户端检查（真实页面 + 真实 Colyseus 连接）：
//   A 页面按咖啡机 / 切投影幕 / 开灯 → B 页面在 500ms 内出现对应状态；
//   A 从 >2m 处操作 → 服务端拒绝，A 回滚、B 不变；
//   A 刷新后 → 灯 / 投影幕恢复到服务端状态。
//
// 用法（需要一个空闲端口；5204 被占用时用 --port 5206）：
//   node scripts/headless-interact.mjs --port 5206 --report /tmp/b4-browser.json \
//     --screenshot /tmp/b4-interact.png
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const option = (name, fallback) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : fallback;
};
const port = Number(option('--port', 5204));
const reportPath = option('--report', '');
const screenshotPath = option('--screenshot', '');
const appUrl = `http://127.0.0.1:${port}/`;
const LATENCY_BUDGET = 500;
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

async function launchServer() {
  const child = spawn(process.execPath, ['server/index.js', '--dev'], {
    cwd: projectRoot,
    env: { ...process.env, PORT: String(port), OFFICE_HOST: '127.0.0.1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', () => {});
  child.stderr.on('data', () => {});
  await waitFor(async () => (await fetch(appUrl)).ok, 30000);
  // Vite 首次编译完成前页面会是空的；等到入口表单存在。
  await waitFor(async () => (await (await fetch(appUrl)).text()).includes('visitor-form'), 30000);
  return child;
}

async function launchChrome(debugPort) {
  const chrome = findChrome();
  if (!chrome) throw new Error('Chrome not found; set CHROME_BIN');
  const profile = await mkdtemp(path.join(tmpdir(), 'f11-b4-chrome-'));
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

async function openVisitorPage(debugPort, name) {
  const page = await createPage(debugPort);
  const cdp = new Cdp(page.webSocketDebuggerUrl);
  await cdp.connect();
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  const evaluate = makeEvaluator(cdp);
  const loaded = new Promise(resolve => cdp.on('Page.loadEventFired', resolve));
  await cdp.send('Page.navigate', { url: appUrl });
  await loaded;
  await submitName(evaluate, name);
  await waitFor(() => evaluate(`typeof window.__f11interact === 'function'`), 30000);
  await waitFor(() => evaluate(`document.querySelector('#room-status').textContent.includes('人在线')`), 15000);
  return { cdp, evaluate };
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

async function debugOf(page) {
  return page.evaluate('window.__f11debug ? window.__f11debug() : null');
}

async function waitDebug(page, predicate, timeout = 2000, interval = 20) {
  return waitFor(async () => {
    const debug = await debugOf(page);
    return debug && predicate(debug) ? debug : false;
  }, timeout, interval);
}

async function main() {
  const server = await launchServer();
  const debugPort = 9300 + Math.floor(Math.random() * 500);
  const chrome = await launchChrome(debugPort);
  const report = { url: appUrl, latencies: {}, farRejection: {}, refresh: {} };
  const pages = [];
  try {
    const a = await openVisitorPage(debugPort, '页面探针 A');
    const b = await openVisitorPage(debugPort, '页面探针 B');
    pages.push(a, b);

    const standAt = async (page, [x, z]) => {
      await page.evaluate(`window.__f11teleport(${x}, ${z})`);
      await sleep(80);
    };

    // A 操作 → B 页面出现状态，记录从 evaluate 开始到 B 观察到变化的墙钟时间。
    const trigger = async (id, predicate) => {
      const started = performance.now();
      await a.evaluate(`window.__f11interact(${JSON.stringify(id)})`);
      const debug = await waitDebug(b, predicate);
      const ms = Math.round((performance.now() - started) * 10) / 10;
      if (ms > LATENCY_BUDGET) throw new Error(`${id} took ${ms}ms, over ${LATENCY_BUDGET}ms`);
      return { ms, debug };
    };

    // 1. 咖啡机（一次性动画）。B 的 cycle.active 在收到事件时立即为真。
    await standAt(a, [3.9, 5.0]);
    report.latencies.coffee = await trigger('coffee', debug => debug.coffeeActive === true);

    // 2. 投影幕（持久状态）。
    await standAt(a, [-2.53, -2.95]);
    report.latencies.screen = await trigger('screen', debug => debug.screenLowered === true);

    // 3. 灯（持久状态）。
    await standAt(a, [4.7, 5.4]);
    report.latencies.lights = await trigger('lights', debug => debug.lightsOn === false);

    // 4. 距离外：A 传送到入口后按灯。A 本地先乐观打开，服务端拒绝后应回滚；
    //    B 的灯必须保持关闭。
    await standAt(a, [7.9, 3.4]);
    const before = await debugOf(a);
    if (before.lightsOn !== false) throw new Error('expected lights off before far interaction');
    const started = performance.now();
    await a.evaluate(`window.__f11interact('lights')`);
    const reverted = await waitDebug(a, debug => debug.lightsOn === false, 2000);
    report.farRejection = {
      ms: Math.round((performance.now() - started) * 10) / 10,
      rolledBackTo: reverted.lightsOn,
    };
    await sleep(350);
    const bAfter = await debugOf(b);
    report.farRejection.bLightsOn = bAfter.lightsOn;
    if (bAfter.lightsOn !== false) throw new Error('far interaction changed B');

    // 5. 刷新 A：状态必须从服务端快照恢复。
    const loaded = new Promise(resolve => a.cdp.on('Page.loadEventFired', resolve));
    await a.cdp.send('Page.reload');
    await loaded;
    await submitName(a.evaluate, '页面探针 A2');
    await waitFor(() => a.evaluate(`typeof window.__f11interact === 'function'`), 30000);
    await waitFor(() => a.evaluate(`document.querySelector('#room-status').textContent.includes('人在线')`), 15000);
    const refreshed = await waitDebug(a,
      debug => debug.lightsOn === false && debug.screenLowered === true
        && debug.interact.lightsOn === false && debug.interact.screenLowered === true, 5000);
    report.refresh = {
      lightsOn: refreshed.lightsOn,
      screenLowered: refreshed.screenLowered,
      interact: refreshed.interact,
    };

    if (screenshotPath) {
      await b.cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
      const shot = await b.cdp.send('Page.captureScreenshot', { format: 'png' });
      await writeFile(screenshotPath, Buffer.from(shot.data, 'base64'));
    }

    // 只保留可读字段，避免把整份 debug 对象塞进报告。
    for (const key of Object.keys(report.latencies)) {
      const entry = report.latencies[key];
      report.latencies[key] = {
        ms: entry.ms,
        lightsOn: entry.debug.lightsOn,
        screenLowered: entry.debug.screenLowered,
        coffeeActive: entry.debug.coffeeActive,
      };
    }

    console.log(JSON.stringify(report, null, 2));
    if (reportPath) await writeFile(reportPath, JSON.stringify(report, null, 2));
    console.error('\nOK: 浏览器双客户端 500ms 内同步、距离拒绝回滚、刷新恢复全部通过');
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