// S5 客户演示页的宿主接线：创建 iframe、收发 postMessage、渲染事件日志与代码片段。
// 纯函数（URL / 片段 / 事件摘要 / 主题预设）在 hostTools.js。

import {
  THEME_PRESETS, buildEmbedUrl, buildHostSnippet, cloneTheme, defaultTheme,
  formatJson, summarizeEvent, withAccent,
} from './hostTools.js';

const $ = id => document.getElementById(id);
const EVENT_FILTERS = ['join', 'interact', 'sceneChange', 'status'];
const MAX_LOG = 150;
const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

const isHttp = location.protocol === 'http:' || location.protocol === 'https:';
const testMode = new URLSearchParams(location.search).has('test');

const frame = $('demo-frame');
const stage = $('demo-stage');
const statusText = $('demo-status');
const onlineText = $('demo-online');
const sceneLabel = $('demo-scene-label');
const themeLabel = $('demo-theme-label');
const metaText = $('demo-meta');
const logBox = $('demo-log');
const logEmpty = $('demo-log-empty');
const filterBox = $('demo-filters');
const presetBox = $('demo-presets');
const accentInput = $('demo-accent');
const sceneSelect = $('demo-scene');
const codeBox = $('demo-code');
const copyStatus = $('demo-copy-status');
const fileWarning = $('demo-file-warning');

const embedUrl = buildEmbedUrl(location.href, { scene: 'showroom' });
const embedOrigin = new URL(embedUrl).origin;
const state = {
  ready: null,
  readyCount: 0,
  currentScene: 'showroom',
  currentSceneLabel: '展厅',
  currentTheme: defaultTheme(),
  themeName: THEME_PRESETS[0].label,
  filter: 'all',
  tab: 'same',
  log: [],
  counts: { all: 0, join: 0, interact: 0, sceneChange: 0, status: 0 },
  pending: new Map(),
  seq: 0,
  destroyed: false,
};

function addLog(event, title, detail = '') {
  const entry = { event, title, detail, at: new Date() };
  state.log.unshift(entry);
  if (state.log.length > MAX_LOG) state.log.length = MAX_LOG;
  state.counts.all += 1;
  if (EVENT_FILTERS.includes(event)) state.counts[event] += 1;
  renderLog();
}

function renderLog() {
  const active = state.filter;
  const entries = active === 'all'
    ? state.log
    : state.log.filter(entry => entry.event === active);
  logBox.replaceChildren();
  for (const entry of entries) {
    const item = document.createElement('li');
    item.className = 'log-item';
    item.dataset.event = entry.event;
    const head = document.createElement('div');
    head.className = 'log-head';
    const badge = document.createElement('span');
    badge.className = `log-badge is-${entry.event}`;
    badge.textContent = entry.event;
    const time = document.createElement('time');
    time.className = 'log-time';
    time.textContent = entry.at.toLocaleTimeString('zh-CN', { hour12: false });
    head.append(badge, time);
    const title = document.createElement('p');
    title.className = 'log-title';
    title.textContent = entry.title;
    item.append(head, title);
    if (entry.detail) {
      const detail = document.createElement('p');
      detail.className = 'log-detail';
      detail.textContent = entry.detail;
      item.append(detail);
    }
    logBox.append(item);
  }
  logEmpty.hidden = entries.length > 0;
  for (const button of filterBox.querySelectorAll('button')) {
    const key = button.dataset.filter;
    button.setAttribute('aria-pressed', String(key === active));
    const count = button.querySelector('.filter-count');
    if (count) count.textContent = String(state.counts[key] ?? 0);
  }
}

function setStatus(text, tone = '') {
  statusText.textContent = text;
  statusText.dataset.tone = tone;
}

function setOnline(online, text = '') {
  if (typeof online !== 'boolean') return;
  onlineText.textContent = text || (online ? '联机' : '单人模式');
  onlineText.dataset.online = String(online);
}

function setScene(sceneId, label) {
  if (sceneId) {
    state.currentScene = sceneId;
    if ([...sceneSelect.options].some(option => option.value === sceneId)) {
      sceneSelect.value = sceneId;
    }
  }
  if (label) state.currentSceneLabel = label;
  sceneLabel.textContent = state.currentSceneLabel
    ? `${state.currentSceneLabel} · ${sceneId || state.currentScene}`
    : (sceneId || state.currentScene);
}

function post(message) {
  if (!frame.contentWindow) return;
  frame.contentWindow.postMessage(message, embedOrigin);
}

function sendCommand(method, args) {
  if (!state.ready) {
    addLog('command', `→ ${method}（等待 ready）`, '');
    return null;
  }
  const id = `demo-${++state.seq}`;
  state.pending.set(id, method);
  addLog('command', `→ ${method}`, formatJson(args));
  post({ type: 'f11:command', protocol: 1, id, method, args });
  return id;
}

function applyTheme(theme, label) {
  state.currentTheme = cloneTheme(theme);
  state.themeName = label;
  themeLabel.textContent = label;
  accentInput.value = state.currentTheme.palette.accent;
  for (const button of presetBox.querySelectorAll('button')) {
    button.setAttribute('aria-pressed', String(button.dataset.preset === label));
  }
  renderSnippet();
  return sendCommand('setTheme', cloneTheme(state.currentTheme));
}

function renderPresets() {
  presetBox.replaceChildren();
  for (const preset of THEME_PRESETS) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'preset';
    button.dataset.preset = preset.label;
    button.dataset.needsReady = '';
    button.setAttribute('aria-pressed', String(preset.label === state.themeName));
    const swatch = document.createElement('span');
    swatch.className = 'swatch';
    swatch.style.background = preset.theme.palette.accent;
    button.append(swatch, document.createTextNode(preset.label));
    button.addEventListener('click', () => {
      if (!state.ready) return;
      applyTheme(preset.theme, preset.label);
      addLog('theme', `setTheme · ${preset.label}`, preset.theme.palette.accent);
    });
    presetBox.append(button);
  }
}

function renderSnippet() {
  const mode = state.tab;
  const snippet = buildHostSnippet({
    embedUrl,
    theme: state.currentTheme,
    mode,
  });
  codeBox.textContent = snippet;
  for (const button of document.querySelectorAll('[data-tab]')) {
    button.setAttribute('aria-pressed', String(button.dataset.tab === mode));
  }
}

async function copySnippet() {
  const text = codeBox.textContent;
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const helper = document.createElement('textarea');
    helper.value = text;
    helper.setAttribute('readonly', '');
    helper.style.cssText = 'position:fixed;left:-9999px;top:0';
    document.body.append(helper);
    helper.select();
    try {
      document.execCommand('copy');
    } finally {
      helper.remove();
    }
  }
  copyStatus.textContent = '已复制到剪贴板';
  copyStatus.dataset.tone = 'ok';
  clearTimeout(copySnippet.timer);
  copySnippet.timer = setTimeout(() => {
    copyStatus.textContent = '';
    copyStatus.dataset.tone = '';
  }, 2200);
}

function handleReady(message) {
  state.ready = message;
  state.readyCount += 1;
  const scene = message.scene ?? {};
  const sceneId = scene.id || 'showroom';
  setScene(sceneId, scene.label || '');
  setStatus(`已就绪 · ${scene.label || sceneId}`, 'ok');
  metaText.textContent = [
    message.version ? `v${message.version}` : '',
    Array.isArray(message.scenes) ? `${message.scenes.length} 个场景` : '',
    message.configHash ? `config ${String(message.configHash).slice(0, 8)}` : '',
  ].filter(Boolean).join(' · ');
  addLog('ready', 'f11:ready · iframe 已连接', `${message.version || ''} ${message.configHash || ''}`.trim());
  // 每次 ready（包括宿主点击「重新加载」）都重新应用当前主题与名字。
  post({
    type: 'f11:init',
    protocol: 1,
    name: '演示访客',
    theme: cloneTheme(state.currentTheme),
  });
  enableControls(true);
}

function handleEvent(event, payload) {
  if (event === 'resize') return;
  const summary = summarizeEvent(event, payload);
  addLog(event, summary.title, summary.detail);
  if (event === 'status') {
    setOnline(payload?.online, payload?.online ? '联机' : '单人模式');
    if (payload?.online) setStatus(`已就绪 · ${payload.text || '联机'}`, 'ok');
  }
  if (event === 'join') setOnline(true, '联机');
  if (event === 'sceneChange') {
    setScene(payload?.sceneId, payload?.label);
    setStatus(`已就绪 · ${payload?.label || payload?.sceneId || '场景'}`, 'ok');
  }
  if (event === 'error') setStatus(`出错 · ${payload?.message || payload?.code || '未知错误'}`, 'error');
}

function handleResponse(message) {
  const method = state.pending.get(message.id);
  state.pending.delete(message.id);
  if (message.ok) {
    addLog('response', `← ${method || message.id} · ok`, formatJson(message.result));
    if (method === 'switchScene' && message.result?.sceneId) {
      setScene(message.result.sceneId, message.result.label);
    }
  } else {
    const error = message.error || {};
    addLog('response', `← ${method || message.id} · ${error.code || 'error'}`, error.message || '');
    if (method === 'setTheme') setStatus(`主题未生效 · ${error.message || error.code}`, 'error');
  }
}

function onMessage(event) {
  if (state.destroyed) return;
  if (event.source !== frame.contentWindow) return;
  if (event.origin !== embedOrigin) return;
  const message = event.data;
  if (!message || typeof message !== 'object') return;
  if (message.type === 'f11:ready') return handleReady(message);
  if (message.type === 'f11:event') return handleEvent(message.event, message.payload);
  if (message.type === 'f11:response') return handleResponse(message);
}

function enableControls(enabled) {
  for (const element of document.querySelectorAll('[data-needs-ready]')) {
    element.disabled = !enabled;
  }
}

function wireControls() {
  filterBox.addEventListener('click', event => {
    const button = event.target.closest('button[data-filter]');
    if (!button) return;
    state.filter = button.dataset.filter;
    renderLog();
  });

  $('demo-accent-apply').addEventListener('click', () => {
    const accent = accentInput.value;
    if (!HEX_COLOR.test(accent)) {
      copyStatus.textContent = '请输入 6 位 hex 颜色';
      copyStatus.dataset.tone = 'error';
      return;
    }
    if (!state.ready) return;
    applyTheme(withAccent(state.currentTheme, accent), '自定义主色');
    addLog('theme', 'setTheme · 自定义主色', accent);
  });

  $('demo-scene-apply').addEventListener('click', () => {
    sendCommand('switchScene', { sceneId: sceneSelect.value });
  });
  $('demo-back-showroom').addEventListener('click', () => {
    sceneSelect.value = 'showroom';
    sendCommand('switchScene', { sceneId: 'showroom' });
  });
  $('demo-reload').addEventListener('click', () => {
    state.ready = null;
    state.pending.clear();
    enableControls(false);
    setStatus('重新加载 iframe…', '');
    addLog('system', '重新加载 iframe', embedUrl);
    frame.src = embedUrl;
  });
  $('demo-fullscreen').addEventListener('click', async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await stage.requestFullscreen();
    } catch {
      addLog('system', '全屏不可用', '请用浏览器菜单进入全屏');
    }
  });

  document.querySelectorAll('[data-tab]').forEach(button => {
    button.addEventListener('click', () => {
      state.tab = button.dataset.tab;
      renderSnippet();
    });
  });
  $('demo-copy').addEventListener('click', copySnippet);
}

function boot() {
  renderPresets();
  renderSnippet();
  renderLog();
  wireControls();
  enableControls(false);
  if (!isHttp) {
    fileWarning.hidden = false;
    setStatus('请通过 http(s) 打开演示页', 'error');
  } else {
    setStatus('正在加载展厅…', '');
  }
  window.addEventListener('message', onMessage);
  frame.src = embedUrl;
}

if (testMode) {
  window.__f11Demo = {
    get state() {
      return {
        ready: state.ready,
        readyCount: state.readyCount,
        scene: state.currentScene,
        themeName: state.themeName,
        theme: cloneTheme(state.currentTheme),
        filter: state.filter,
        tab: state.tab,
        counts: { ...state.counts },
        log: state.log.slice(),
        url: embedUrl,
        origin: embedOrigin,
      };
    },
    get code() { return codeBox.textContent; },
    sendCommand,
    frame,
  };
}

boot();