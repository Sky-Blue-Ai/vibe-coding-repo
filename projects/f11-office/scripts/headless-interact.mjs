#!/usr/bin/env node
// B4 浏览器双客户端检查（真实页面 + 真实 Colyseus 连接）：
//   A 页面按咖啡机 / 切投影幕 / 开灯 → B 页面在 500ms 内出现对应状态；
//   A 从 >2m 处操作 → 服务端拒绝，A 回滚、B 不变；
//   A 刷新后 → 灯 / 投影幕恢复到服务端状态；
//   限流拒绝时发起者本地不出现 ghost 动画；
//   单机 office ↔ rooftop 切换后投影幕 / 灯状态恢复，第一次点击生效。
//
// 用法（脚本会先探测端口，被占用时直接报错，不会误连别的服务）：
//   node scripts/headless-interact.mjs --port 5204 --report /tmp/b4-browser.json \
//     --screenshot /tmp/b4-interact.png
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

// 端口必须是空闲的：若被别的 worktree 占用，直接报错退出，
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

async function openVisitorPage(debugPort, name, { online = true } = {}) {
  const page = await createPage(debugPort);
  const cdp = new Cdp(page.webSocketDebuggerUrl);
  await cdp.connect();
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  const evaluate = makeEvaluator(cdp);
  if (!online) {
    // 指向一个必然连不上的本机端口：页面稳定停在单人模式，场景按钮可用。
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
      source: `window.F11_OFFICE_SERVER = 'ws://127.0.0.1:1';`,
    });
  }
  const loaded = new Promise(resolve => cdp.on('Page.loadEventFired', resolve));
  await cdp.send('Page.navigate', { url: appUrl });
  await loaded;
  await submitName(evaluate, name);
  await waitFor(() => evaluate(`typeof window.__f11Debug?.interact === 'function'`), 30000);
  if (online) {
    await waitFor(() => evaluate(`document.querySelector('#room-status').textContent.includes('人在线')`), 15000);
  } else {
    await waitFor(() => evaluate(`!document.querySelector('#scene-office').disabled`), 10000);
  }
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
  return page.evaluate('window.__f11Debug?.debug ? window.__f11Debug?.debug() : null');
}

async function waitDebug(page, predicate, timeout = 2000, interval = 20) {
  return waitFor(async () => {
    const debug = await debugOf(page);
    return debug && predicate(debug) ? debug : false;
  }, timeout, interval);
}

async function main() {
  await assertPortFree(port);
  const server = await launchServer();
  const debugPort = 9300 + Math.floor(Math.random() * 500);
  const chrome = await launchChrome(debugPort);
  const report = {
    url: appUrl, latencies: {}, initiatorPulse: {}, farRejection: {}, refresh: {},
    rateLimitGhost: {}, sceneSwitch: {},
  };
  const pages = [];
  try {
    const a = await openVisitorPage(debugPort, '页面探针 A');
    const b = await openVisitorPage(debugPort, '页面探针 B');
    pages.push(a, b);

    const standAt = async (page, [x, z]) => {
      await page.evaluate(`window.__f11Debug?.teleport(${x}, ${z})`);
      await sleep(80);
    };

    // A 操作 → B 页面出现状态，记录从 evaluate 开始到 B 观察到变化的墙钟时间。
    const trigger = async (id, predicate) => {
      const started = performance.now();
      await a.evaluate(`window.__f11Debug?.interact(${JSON.stringify(id)})`);
      let debug;
      try {
        debug = await waitDebug(b, predicate);
      } catch (error) {
        console.error(`trigger ${id} failed; A:`, await debugOf(a),
          'B:', await debugOf(b),
          'A status:', await a.evaluate(`document.querySelector('#location').textContent`),
          'A room:', await a.evaluate(`document.querySelector('#room-status').textContent`));
        throw error;
      }
      const ms = Math.round((performance.now() - started) * 10) / 10;
      if (ms > LATENCY_BUDGET) throw new Error(`${id} took ${ms}ms, over ${LATENCY_BUDGET}ms`);
      return { ms, debug };
    };

    // 1. 咖啡机（一次性动画）。B 的 cycle.active 在收到事件时立即为真。
    await standAt(a, [3.9, 5.0]);
    report.latencies.coffee = await trigger('coffee', debug => debug.coffeeActive === true);
    // 联机时发起者不乐观播放 pulse，而是从服务端广播播放：
    // A 自己既要有动画，也要收到自己那条广播（remoteInteracts 只在网络回调里记录）。
    const ownPulse = await waitDebug(a,
      debug => debug.coffeeActive === true && debug.remoteInteracts.some(e => e.objectId === 'coffee' && e.event === 'start'),
      2000);
    report.initiatorPulse = { coffeeActive: ownPulse.coffeeActive, heardBroadcast: true };

    // 2. 投影幕（持久状态）。直接断言泛化状态表的 interact.screen，
    //    不再只依赖 deprecated 的 screenLowered 别名。
    await standAt(a, [-2.53, -2.95]);
    report.latencies.screen = await trigger('screen',
      debug => debug.screenLowered === true && debug.interact.screen === true);

    // 3. 灯（持久状态）。
    await standAt(a, [4.7, 5.4]);
    report.latencies.lights = await trigger('lights',
      debug => debug.lightsOn === false && debug.interact.lights === false);

    // 4. 距离外：A 传送到入口后按灯。A 本地先乐观打开，服务端拒绝后应回滚；
    //    B 的灯必须保持关闭。
    await standAt(a, [7.9, 3.4]);
    const before = await debugOf(a);
    if (before.lightsOn !== false || before.interact.lights !== false) {
      throw new Error('expected lights off before far interaction');
    }
    const started = performance.now();
    await a.evaluate(`window.__f11Debug?.interact('lights')`);
    const reverted = await waitDebug(a,
      debug => debug.lightsOn === false && debug.interact.lights === false, 2000);
    report.farRejection = {
      ms: Math.round((performance.now() - started) * 10) / 10,
      rolledBackTo: reverted.interact.lights,
    };
    await sleep(350);
    const bAfter = await debugOf(b);
    report.farRejection.bLightsOn = bAfter.interact.lights;
    if (bAfter.lightsOn !== false || bAfter.interact.lights !== false) {
      throw new Error('far interaction changed B');
    }

    // 5. 刷新 A：状态必须从服务端快照恢复。
    const loaded = new Promise(resolve => a.cdp.on('Page.loadEventFired', resolve));
    await a.cdp.send('Page.reload');
    await loaded;
    await submitName(a.evaluate, '页面探针 A2');
    await waitFor(() => a.evaluate(`typeof window.__f11Debug?.interact === 'function'`), 30000);
    await waitFor(() => a.evaluate(`document.querySelector('#room-status').textContent.includes('人在线')`), 15000);
    const refreshed = await waitDebug(a,
      debug => debug.lightsOn === false && debug.screenLowered === true
        && debug.interact.lights === false && debug.interact.screen === true, 5000);
    report.refresh = {
      lightsOn: refreshed.lightsOn,
      screenLowered: refreshed.screenLowered,
      interact: refreshed.interact,
    };

    // 6. 限流拒绝不产生 ghost 动画：用 4 次灯开关耗尽本秒配额，第 5 次咖啡机
    //    会被服务端拒绝；发起者本地不应播放那杯咖啡（pulse 只从广播播放）。
    await sleep(1100);
    await standAt(a, [4.2, 5.4]);
    await sleep(120);
    const beforeStart = { a: (await debugOf(a)).coffeeStarts, b: (await debugOf(b)).coffeeStarts };
    await a.evaluate(`(() => {
      for (let i = 0; i < 4; i++) window.__f11Debug?.interact('lights');
      window.__f11Debug?.interact('coffee');
      return true;
    })()`);
    await sleep(700);
    const aGhost = await debugOf(a);
    const bGhost = await debugOf(b);
    report.rateLimitGhost = {
      initiatorCoffeeStarts: aGhost.coffeeStarts - beforeStart.a,
      otherCoffeeStarts: bGhost.coffeeStarts - beforeStart.b,
      denial: aGhost.lastInteractResult?.reason ?? '',
    };
    if (aGhost.lastInteractResult?.reason !== 'rate-limit') {
      console.error('rate-limit step did not get rate-limit denial; A:', aGhost, 'B:', bGhost);
      throw new Error(`expected rate-limit denial, got ${aGhost.lastInteractResult?.reason ?? 'none'}`);
    }
    if (aGhost.coffeeStarts !== beforeStart.a) {
      console.error('ghost coffee on A; events:', aGhost.remoteInteracts);
      throw new Error('rate-limited coffee left a ghost animation on the initiator');
    }
    if (bGhost.coffeeStarts !== beforeStart.b) {
      console.error('coffee leaked to B; A:', aGhost.remoteInteracts, 'B:', bGhost.remoteInteracts);
      throw new Error('rate-limited coffee leaked to the other client');
    }

    // 7. 单机场景切换：办公室降下投影幕 / 关灯 → 天台 → 切回办公室。
    //    视觉必须立刻恢复，且切回后的第一次点击就要改变视觉。
    const solo = await openVisitorPage(debugPort, '单机探针', { online: false });
    pages.push(solo);
    await standAt(solo, [-2.53, -2.95]);
    await solo.evaluate(`window.__f11Debug?.interact('screen')`);
    await waitDebug(solo, debug => debug.screenLowered === true && debug.interact.screen === true);
    await standAt(solo, [4.7, 5.4]);
    await solo.evaluate(`window.__f11Debug?.interact('lights')`);
    await waitDebug(solo, debug => debug.lightsOn === false && debug.interact.lights === false);

    await solo.evaluate(`window.__f11Debug?.switchScene('rooftop')`);
    // 天台没有 state 物件：状态表与派生别名都应为空，不能凭空出现
    // lightsOn:true / screenLowered:false 这种「看起来有状态」的字段。
    const soloRoof = await waitDebug(solo,
      debug => debug.sceneId === 'rooftop' && !debug.sceneSwitching, 2000);
    if (Object.keys(soloRoof.interact).length) {
      throw new Error(`rooftop interact state should be empty, got ${JSON.stringify(soloRoof.interact)}`);
    }
    await solo.evaluate(`window.__f11Debug?.switchScene('office')`);
    const restored = await waitDebug(solo,
      debug => debug.screenLowered === true && debug.lightsOn === false
        && debug.interact.screen === true && debug.interact.lights === false, 2000);
    report.sceneSwitch.restored = {
      screenLowered: restored.screenLowered,
      lightsOn: restored.lightsOn,
      interact: restored.interact,
    };

    await standAt(solo, [-2.53, -2.95]);
    await solo.evaluate(`window.__f11Debug?.interact('screen')`);
    const firstClick = await waitDebug(solo,
      debug => debug.screenLowered === false && debug.interact.screen === false, 2000);
    report.sceneSwitch.firstClick = {
      screenLowered: firstClick.screenLowered,
      interact: firstClick.interact,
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
    console.error('\nOK: 浏览器双客户端同步、发起者广播播放、距离拒绝回滚、刷新恢复、限流无 ghost、单机场景切换恢复全部通过');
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