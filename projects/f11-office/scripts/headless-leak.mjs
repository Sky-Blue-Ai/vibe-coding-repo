#!/usr/bin/env node
// 无依赖的场景切换泄漏检查：用本机 Chrome（CDP）+ Vite dev server，
// 在真实 WebGL 上反复切换「办公室 ↔ 天台」，断言存活 GL buffer 与
// renderer.info.memory.textures 不随切换次数增长。
//
// 用法：
//   node scripts/headless-leak.mjs                 # 自动启动 vite dev server 与本机 Chrome
//   F11_URL=http://127.0.0.1:5199/ node scripts/headless-leak.mjs   # 复用已有 dev server
//   CHROME_BIN=/path/to/chrome node scripts/headless-leak.mjs
//   node scripts/headless-leak.mjs --cycles 5 --report /tmp/f11-leak.json --screenshot /tmp/f11-320.png
//
// 这不是 npm test 的一部分：CI 环境没有 Chrome；`npm test` 里另有无浏览器的
// disposeScene 单元测试。此脚本用于修复前后的人工/CI-optional 复验。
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
const cycles = Number(option('--cycles', 5));
const settleMs = Number(option('--settle', 500));
const reportPath = option('--report', '');
const screenshotPath = option('--screenshot', '');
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

// ── 最小 CDP 客户端（Node 自带 fetch + WebSocket） ──────────────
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
  const profile = await mkdtemp(path.join(tmpdir(), 'f11-chrome-'));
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

const INIT_SCRIPT = `(() => {
  // 单机模式：把联机地址指向一个不可用端口，避免天台/办公室按钮因“联机中”被禁用。
  window.F11_OFFICE_SERVER = 'ws://127.0.0.1:1/';
  const live = new Set();
  window.__f11bufferCount = () => live.size;
  for (const name of ['WebGL2RenderingContext', 'WebGLRenderingContext']) {
    const proto = window[name] && window[name].prototype;
    if (!proto || proto.__f11BufferPatched) continue;
    proto.__f11BufferPatched = true;
    const create = proto.createBuffer;
    const remove = proto.deleteBuffer;
    proto.createBuffer = function (...rest) {
      const buffer = create.apply(this, rest);
      live.add(buffer);
      return buffer;
    };
    proto.deleteBuffer = function (buffer) {
      live.delete(buffer);
      return remove.call(this, buffer);
    };
  }
})();`;

async function main() {
  const vite = externalUrl ? null : await launchVite();
  const debugPort = 9300 + Math.floor(Math.random() * 500);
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

    const frames = (count = 4) => evaluate(
      `new Promise(resolve => { let left = ${count}; const tick = () => (--left <= 0 ? resolve(true) : requestAnimationFrame(tick)); requestAnimationFrame(tick); })`,
      true,
    );

    const loaded = new Promise(resolve => cdp.on('Page.loadEventFired', resolve));
    await cdp.send('Page.navigate', { url: appUrl });
    await loaded;

    await evaluate(`(() => {
      const input = document.querySelector('#visitor-name');
      input.value = 'LeakProbe';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      document.querySelector('#visitor-form').requestSubmit();
      return true;
    })()`);

    await waitFor(() => evaluate(`typeof window.__f11Debug?.switchScene === 'function' && window.__f11Debug?.sceneId?.() === 'office'`));
    // 等待异步环境贴图完成与首批 mesh 上传，避免把一次性预热计成泄漏。
    await frames(10);
    await sleep(settleMs);

    const read = () => evaluate(`(() => {
      const memory = window.__f11Debug?.debug ? window.__f11Debug?.debug() : {};
      return {
        scene: window.__f11Debug?.sceneId?.(),
        textures: memory.textures,
        geometries: memory.geometries,
        buffers: window.__f11bufferCount?.(),
        appBuffers: window.__f11Debug?.buffers?.(),
        world: window.__f11Debug?.world?.(),
      };
    })()`);

    const switchTo = async id => {
      const duration = await evaluate(`(() => {
        const started = performance.now();
        window.__f11Debug?.switchScene(${JSON.stringify(id)});
        return performance.now() - started;
      })()`);
      await frames(6);
      const memory = await read();
      return { ...memory, loadMs: Math.round(duration * 10) / 10 };
    };

    const samples = { office: [], rooftop: [] };
    samples.office.push({ cycle: 0, ...(await read()), loadMs: null }); // 首次进入（预热后）
    for (let cycle = 1; cycle <= cycles; cycle++) {
      samples.rooftop.push({ cycle, ...(await switchTo('rooftop')) });
      samples.office.push({ cycle, ...(await switchTo('office')) });
    }

    const stable = list => {
      const keys = ['textures', 'geometries', 'buffers', 'appBuffers'];
      const first = list[0];
      const drift = Object.fromEntries(keys.map(key => [key, list[list.length - 1][key] - first[key]]));
      const range = Object.fromEntries(keys.map(key => [key, Math.max(...list.map(s => s[key])) - Math.min(...list.map(s => s[key]))]));
      return {
        first,
        last: list[list.length - 1],
        drift,
        range,
        ok: keys.every(key => list.every(sample => sample[key] === first[key])),
      };
    };
    const result = {
      url: appUrl,
      cycles,
      office: samples.office,
      rooftop: samples.rooftop,
      stability: {
        // 首次进入（cycle 0）与切回后的构建有一次性差异（异步上传），
        // 泄漏判定只看反复切换的 cycle 1..N 是否逐次完全一致。
        office: stable(samples.office.slice(1)),
        rooftop: stable(samples.rooftop),
      },
    };

    // 320px 窄屏布局检查 + 截图。
    if (screenshotPath) {
      await cdp.send('Emulation.setDeviceMetricsOverride', {
        width: 320, height: 568, deviceScaleFactor: 1, mobile: true,
      });
      await frames(8);
      const layout = await evaluate(`(() => {
        const ids = ['.scene-tools', '.camera-tools', '.zone-tools', '.time-panel', '.map-card'];
        const boxes = ids.map(selector => {
          const rect = document.querySelector(selector)?.getBoundingClientRect();
          return rect ? { selector, x: rect.x, y: rect.y, width: rect.width, height: rect.height,
            right: rect.right, bottom: rect.bottom } : null;
        }).filter(Boolean);
        const overlaps = [];
        for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
          const a = boxes[i], b = boxes[j];
          const width = Math.min(a.right, b.right) - Math.max(a.x, b.x);
          const height = Math.min(a.bottom, b.bottom) - Math.max(a.y, b.y);
          if (width > 0.5 && height > 0.5) overlaps.push([a.selector, b.selector, Math.round(width), Math.round(height)]);
        }
        return { width: innerWidth, height: innerHeight, boxes, overlaps };
      })()`);
      const shot = await cdp.send('Page.captureScreenshot', { format: 'png' });
      await writeFile(screenshotPath, Buffer.from(shot.data, 'base64'));
      result.layout320 = layout;
    }

    console.log(JSON.stringify(result, null, 2));
    if (reportPath) await writeFile(reportPath, JSON.stringify(result, null, 2));

    const failure = !result.stability.office.ok || !result.stability.rooftop.ok
      || (result.layout320 && result.layout320.overlaps.length > 0);
    if (failure) {
      console.error('\nFAIL: 场景切换后资源计数不稳定' +
        (result.layout320?.overlaps.length ? ' / 320px 控件重叠' : ''));
      process.exitCode = 1;
    } else {
      console.error('\nOK: 5 次切换后 office/rooftop 的 texture、geometry、buffer 计数稳定');
    }
  } finally {
    cdp?.close();
    chrome?.kill('SIGKILL');
    vite?.kill('SIGKILL');
    await rm(profile, { recursive: true, force: true }).catch(() => {});
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});