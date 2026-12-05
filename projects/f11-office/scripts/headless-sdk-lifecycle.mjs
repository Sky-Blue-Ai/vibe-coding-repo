#!/usr/bin/env node
// S2a SDK 生命周期检查（本机 Chrome + CDP + Vite dev server）：
//   1. 同一页面连续 createSpace → destroy 10 次，观察 WebGL buffer / texture
//      在每次 ready 阶段是否稳定、destroy 后是否回到基线；
//   2. 事件语义：ready 恰好一次、sceneChange 每次切换一次、interact 单机一次；
//   3. destroy 幂等（第二次返回 false），destroy 后不再回调、debug 命名空间移除；
//   4. getState 形状（场景 / 自己 / peerCount）与 interact 动作值；
//   5. SDK 插入模板时，destroy 后容器清空、viewport class 移除。
//
// 用法：
//   node scripts/headless-sdk-lifecycle.mjs
//   F11_URL=http://127.0.0.1:5199/ node scripts/headless-sdk-lifecycle.mjs
//   node scripts/headless-sdk-lifecycle.mjs --cycles 10 --report /tmp/f11-sdk.json
//
// 与 headless-leak.mjs 一样不属于 npm test：CI 没有 Chrome。
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const option = (name, fallback) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : fallback;
};
const cycles = Number(option('--cycles', 10));
const reportPath = option('--report', '');
const externalUrl = process.env.F11_URL || option('--url', '');
const port = Number(process.env.F11_PORT || 5199);
const appUrl = externalUrl || `http://127.0.0.1:${port}/`;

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

async function launchVite() {
  const viteBin = path.join(projectRoot, 'node_modules', 'vite', 'bin', 'vite.js');
  if (!existsSync(viteBin)) throw new Error(`vite not found at ${viteBin}; run npm ci first`);
  const child = spawn(process.execPath, [viteBin, '--host', '127.0.0.1', '--port', String(port), '--strictPort'], {
    cwd: projectRoot,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', () => {});
  child.stderr.on('data', () => {});
  await waitFor(async () => (await fetch(appUrl)).ok, 30000);
  return child;
}

async function launchChrome(debugPort) {
  const chrome = findChrome();
  if (!chrome) throw new Error('Chrome not found; set CHROME_BIN');
  const profile = await mkdtemp(path.join(tmpdir(), 'f11-sdk-chrome-'));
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

// 每个 WebGL context 单独跟踪 buffer / texture；context 丢失时整组移除。
// 这样 createSpace → destroy 反复 10 次后，已销毁 context 的资源不会算作泄漏。
const INIT_SCRIPT = `(() => {
  window.F11_OFFICE_SERVER = 'ws://127.0.0.1:1/';
  const live = new Map(); // context -> { buffers:Set, textures:Set }
  const entryFor = context => {
    let entry = live.get(context);
    if (!entry) {
      entry = { buffers: new Set(), textures: new Set() };
      live.set(context, entry);
      try {
        context.canvas.addEventListener('webglcontextlost', () => live.delete(context), { once: true });
      } catch { /* 测试环境不支持也不影响计数 */ }
    }
    return entry;
  };
  const patch = (proto, kind, createName, deleteName) => {
    if (proto['__f11Tracked' + createName]) return;
    proto['__f11Tracked' + createName] = true;
    const create = proto[createName];
    const remove = proto[deleteName];
    proto[createName] = function (...rest) {
      const handle = create.apply(this, rest);
      entryFor(this)[kind].add(handle);
      return handle;
    };
    proto[deleteName] = function (handle) {
      live.get(this)?.[kind].delete(handle);
      return remove.call(this, handle);
    };
  };
  for (const name of ['WebGL2RenderingContext', 'WebGLRenderingContext']) {
    const proto = window[name] && window[name].prototype;
    if (!proto) continue;
    patch(proto, 'buffers', 'createBuffer', 'deleteBuffer');
    patch(proto, 'textures', 'createTexture', 'deleteTexture');
  }
  window.__sdkLive = () => {
    let buffers = 0, textures = 0;
    for (const entry of live.values()) {
      buffers += entry.buffers.size;
      textures += entry.textures.size;
    }
    return { buffers, textures, contexts: live.size };
  };
  window.__sdkNoInternals = () => Object.keys(window).filter(key => key.startsWith('__f11'));
})();`;

async function main() {
  const vite = externalUrl ? null : await launchVite();
  const debugPort = 9800 + Math.floor(Math.random() * 500);
  const { child: chrome, profile } = await launchChrome(debugPort);
  let page;
  let cdp;
  try {
    page = await createPage(debugPort);
    cdp = new Cdp(page.webSocketDebuggerUrl);
    await cdp.connect();
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: INIT_SCRIPT });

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
    await cdp.send('Page.navigate', { url: appUrl });
    await loaded;

    // 不提交入口表单：直接用动态 import 在空容器里走嵌入式 SDK 路径。
    const result = await evaluate(`(async () => {
      const { createSpace } = await import('/src/sdk/createSpace.js');
      const frames = (count = 4) => new Promise(resolve => {
        let left = count;
        const tick = () => (--left <= 0 ? resolve(true) : requestAnimationFrame(tick));
        requestAnimationFrame(tick);
      });
      const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
      const mount = document.createElement('div');
      mount.style.cssText = 'position:fixed;inset:0;z-index:9999';
      document.body.append(mount);
      const samples = [];
      for (let cycle = 1; cycle <= ${cycles}; cycle++) {
        const events = { ready: 0, join: 0, peers: 0, interact: 0, sceneChange: 0, status: 0, error: 0 };
        const interactPayloads = [];
        const api = createSpace(mount, { name: 'SdkProbe' });
        const offs = Object.keys(events).map(type => api.on(type, payload => {
          events[type] += 1;
          if (type === 'interact') {
            interactPayloads.push({ event: payload.event, action: payload.action, objectId: payload.objectId });
          }
        }));
        await new Promise((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error('ready event timeout')), 15000);
          api.on('ready', () => { clearTimeout(timer); resolve(); });
        });
        // 等异步天空贴图完成，否则每轮 texture 计数会差一张。
        const skyStart = performance.now();
        while (!window.__f11Debug?.sky?.backdropMaterial && performance.now() - skyStart < 8000) {
          await sleep(40);
        }
        await frames(8);
        await sleep(150);

        // 主题切换回归：连续 20 次 setTheme 不应新建纹理 / 几何体，getTheme
        // 必须返回副本。耗时也记录在报告里，用于解释 PR 中 0.3–0.7s 的来源。
        const themeMemoryBefore = window.__f11Debug.debug();
        const themeStart = performance.now();
        let themeCopyOk = true;
        const themeRounds = 20;
        for (let round = 0; round < themeRounds; round++) {
          const accent = round % 2 === 0 ? '#ff0066' : '#168673';
          api.setTheme({ palette: { accent } });
          const copy = api.getTheme();
          copy.palette.accent = '#000000';
          copy.brand.name = 'mutated-copy';
          const again = api.getTheme();
          if (again.palette.accent !== accent || again.brand.name === 'mutated-copy') themeCopyOk = false;
        }
        const themeElapsedMs = performance.now() - themeStart;
        const themeMemoryAfter = window.__f11Debug.debug();
        const themeMemoryStable = themeMemoryBefore.textures === themeMemoryAfter.textures
          && themeMemoryBefore.geometries === themeMemoryAfter.geometries;

        const state = api.getState();
        const memory = window.__f11Debug.debug();
        const liveAtReady = window.__sdkLive();
        // 单机互动 + 两次场景切换，验证事件每发生一次只派发一次。
        window.__f11Debug.interact('lights');
        window.__f11Debug.switchScene('rooftop');
        window.__f11Debug.switchScene('office');
        const eventsBeforeDestroy = { ...events };
        const destroyed = api.destroy();
        const destroyedAgain = api.destroy();
        const stateAfterDestroy = api.getState();
        const internalsAfterDestroy = window.__sdkNoInternals();
        // SDK 向空容器插入了覆盖层；destroy 后应只留下宿主的节点（这里是 0 个）。
        const containerChildrenAfterDestroy = mount.children.length;
        const containerClassAfterDestroy = mount.className;
        // 等 context 丢失事件与浏览器回收。
        await sleep(150);
        await frames(2);
        const liveAfterDestroy = window.__sdkLive();
        const eventsAfterWait = { ...events };
        for (const off of offs) off();
        samples.push({
          cycle,
          memory: {
            textures: memory.textures,
            geometries: memory.geometries,
            buffers: memory.buffers,
            calls: memory.calls,
            triangles: memory.triangles,
          },
          liveAtReady,
          liveAfterDestroy,
          state,
          events: eventsBeforeDestroy,
          interactPayloads,
          eventsAfterWait,
          theme: {
            rounds: themeRounds,
            elapsedMs: themeElapsedMs,
            memoryStable: themeMemoryStable,
            copyOk: themeCopyOk,
            memoryBefore: {
              textures: themeMemoryBefore.textures,
              geometries: themeMemoryBefore.geometries,
            },
            memoryAfter: {
              textures: themeMemoryAfter.textures,
              geometries: themeMemoryAfter.geometries,
            },
          },
          destroyed,
          destroyedAgain,
          stateAfterDestroy,
          internalsAfterDestroy,
          containerChildrenAfterDestroy,
          containerClassAfterDestroy,
        });
      }
      mount.remove();
      return samples;
    })()`, true);

    const stableKeys = ['textures', 'geometries', 'buffers'];
    const memoryStable = samplesStable(result.map(sample => sample.memory), stableKeys);
    const liveStable = samplesStable(result.map(sample => sample.liveAtReady), ['buffers', 'textures']);
    const destroyClean = result.every(sample =>
      sample.liveAfterDestroy.buffers === 0 && sample.liveAfterDestroy.textures === 0
      && sample.liveAfterDestroy.contexts === 0);
    const eventsOk = result.every(sample =>
      sample.events.ready === 1
      && sample.events.sceneChange === 2
      && sample.events.interact === 1
      && sample.events.error === 0
      && JSON.stringify(sample.events) === JSON.stringify(sample.eventsAfterWait)
      // 单机 interact 也使用动作值（event / action 都是 toggle）。
      && sample.interactPayloads.length === 1
      && sample.interactPayloads[0].objectId === 'lights'
      && sample.interactPayloads[0].event === 'toggle'
      && sample.interactPayloads[0].action === 'toggle');
    const destroyOk = result.every(sample =>
      sample.destroyed === true && sample.destroyedAgain === false
      && sample.stateAfterDestroy.destroyed === true
      && sample.internalsAfterDestroy.length === 0
      // SDK 插入模板时，destroy 后容器应恢复为空，且不残留 viewport class。
      && sample.containerChildrenAfterDestroy === 0
      && !sample.containerClassAfterDestroy.split(/\s+/).includes('viewport'));
    const stateOk = result.every(sample =>
      sample.state.sceneId === 'office'
      && sample.state.self?.name === 'SdkProbe'
      && typeof sample.state.peerCount === 'number'
      && !('peers' in sample.state)
      && typeof sample.state.onlineCount === 'number');
    const themeOk = result.every(sample => sample.theme.memoryStable && sample.theme.copyOk);
    const themeTimings = result.map(sample => sample.theme.elapsedMs);
    const themeMs = {
      min: Math.min(...themeTimings),
      max: Math.max(...themeTimings),
      avg: themeTimings.reduce((sum, value) => sum + value, 0) / themeTimings.length,
    };

    const report = {
      url: appUrl,
      cycles,
      samples: result,
      summary: {
        memoryStable,
        liveStable,
        destroyClean,
        eventsOk,
        destroyOk,
        stateOk,
        themeOk,
        themeMs,
        first: result[0] && {
          memory: result[0].memory,
          liveAtReady: result[0].liveAtReady,
          liveAfterDestroy: result[0].liveAfterDestroy,
        },
        last: result.at(-1) && {
          memory: result.at(-1).memory,
          liveAtReady: result.at(-1).liveAtReady,
          liveAfterDestroy: result.at(-1).liveAfterDestroy,
        },
      },
    };
    console.log(JSON.stringify(report, null, 2));
    if (reportPath) await writeFile(reportPath, JSON.stringify(report, null, 2));

    const ok = memoryStable.ok && liveStable.ok && destroyClean && eventsOk && destroyOk && stateOk && themeOk;
    console.error(`\n主题切换：每轮 20 次 setTheme，耗时 min ${themeMs.min.toFixed(1)}ms / avg ${themeMs.avg.toFixed(1)}ms / max ${themeMs.max.toFixed(1)}ms；textures/geometries 稳定=${themeOk}`);
    if (!ok) {
      console.error('\nFAIL: SDK 生命周期检查未通过');
      process.exitCode = 1;
    } else {
      console.error(`\nOK: ${cycles} 次 createSpace/destroy 后 texture/geometry/buffer 稳定，事件、容器清理、destroy 语义与主题切换正确`);
    }
  } finally {
    cdp?.close();
    chrome?.kill('SIGKILL');
    vite?.kill('SIGKILL');
    await rm(profile, { recursive: true, force: true }).catch(() => {});
  }
}

function samplesStable(samples, keys) {
  const first = samples[0];
  const last = samples[samples.length - 1];
  const drift = Object.fromEntries(keys.map(key => [key, last[key] - first[key]]));
  const range = Object.fromEntries(keys.map(key => [key,
    Math.max(...samples.map(sample => sample[key])) - Math.min(...samples.map(sample => sample[key]))]));
  return {
    first: Object.fromEntries(keys.map(key => [key, first[key]])),
    last: Object.fromEntries(keys.map(key => [key, last[key]])),
    drift,
    range,
    ok: keys.every(key => samples.every(sample => sample[key] === first[key])),
  };
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});