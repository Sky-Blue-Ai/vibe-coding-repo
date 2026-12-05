// S2c：iframe 壳。宿主用一段 HTML 嵌入 embed.html，所有控制都走 postMessage。
//
// 这个模块只做三件事：
//   1. 读取 URL（space / scene / origin）并创建 createSpace；
//   2. 把 SDK 事件转到父窗口，把父窗口的 f11:init / f11:command 转给 SDK；
//   3. 处理 origin 白名单、消息结构校验、幂等 id、尺寸通知与销毁。
//
// 协议 / 安全校验的纯函数在 embedProtocol.js；这里不直接信任任何消息字段。

import {
  COMMAND_METHODS, MESSAGE_TYPES, PROTOCOL_VERSION,
  checkInitVersion, createIdempotencyCache, createOriginPolicy, normalizeCommand,
  normalizeMessageId, parseEmbedParams, parseOriginList, parseParentMessage,
  protocolMismatch, sanitizeEventPayload, serializeCommandError,
} from './embedProtocol.js';
import {
  buildVersion, configHash, isSceneId, sceneOrder, schemaVersion, spaceConfig,
} from '../layout.js';

const DEV = Boolean(import.meta.env?.DEV);
const MAX_OUTBOX = 64;
const isBrowser = typeof window !== 'undefined';
const isFramed = isBrowser && window.parent !== window.self;

let activeEmbed = null;

// 父窗口的默认消息目标：
//   - 有 referrer 且 referrer origin 在白名单里 → 用它（浏览器生成，不可由页面伪造）；
//   - 只配置了一个跨域 origin → 用它；
//   - 只有同源 → 同源；
//   - 配置了多个跨域 origin 但拿不到 referrer → ready 用 '*' 广播（仅版本元数据），
//     事件仍等到收到一条合法 init/command、确定 trustedOrigin 后再发。
function referrerOrigin() {
  try {
    return document.referrer ? new URL(document.referrer).origin : '';
  } catch {
    return '';
  }
}

function pickReadyTarget(policy) {
  const referrer = referrerOrigin();
  if (referrer && policy.allows(referrer)) return referrer;
  const configured = policy.origins.filter(origin => origin !== policy.selfOrigin);
  if (configured.length === 1) return configured[0];
  if (configured.length === 0) return policy.selfOrigin || null;
  return '*';
}

function configUrlInvalid(value) {
  if (typeof value !== 'string' || !value.trim() || value.length > 2048) return true;
  try {
    const url = new URL(value, window.location.href);
    return url.protocol !== 'http:' && url.protocol !== 'https:';
  } catch {
    return true;
  }
}

let mounting = null;

// 创建一个 iframe 实例，返回 { destroy, getState, debug }。
// 同一页面只允许一个实例：SDK 的材质 / DOM id 都是单实例设计。
// 用 mounting 让并发调用共享同一次创建，避免两个 createSpace 同时挂载。
export function mountEmbed(options = {}) {
  if (!isBrowser) return Promise.reject(new TypeError('mountEmbed 只能在浏览器中调用'));
  if (activeEmbed) return Promise.resolve(activeEmbed);
  if (mounting) return mounting;
  mounting = createEmbed(options).finally(() => {
    mounting = null;
  });
  return mounting;
}

async function createEmbed({ container, params: paramOverride } = {}) {
  const params = paramOverride ?? parseEmbedParams(window.location.search, {
    selfOrigin: window.location.origin,
    sceneIds: sceneOrder,
    defaultScene: spaceConfig.space.defaultScene,
    spaceIds: [spaceConfig.space.id],
    defaultSpace: spaceConfig.space.id,
  });
  const root = container ?? document.querySelector('#f11-embed');
  if (!root) throw new Error('缺少 #f11-embed 容器');

  const framed = window.parent !== window.self;
  const policy = createOriginPolicy({
    selfOrigin: window.location.origin,
    allow: params.allowedOrigins,
    // 部署方可以在加载 embed.js 之前写 window.F11_EMBED_ALLOWED_ORIGINS；
    // 一旦写入就是权威白名单，URL 里的 origin 参数不能扩大它。
    lock: parseOriginList(window.F11_EMBED_ALLOWED_ORIGINS ?? ''),
  });
  const readyTarget = framed ? pickReadyTarget(policy) : null;

  // createSpace 体积大（Three.js），只在实际作为 iframe / ?embed=1 打开时才加载；
  // 顶层宿主示例页（embed.html 直接打开）不会把 3D 运行时下载下来。
  const { createSpace } = await import('./createSpace.js');
  const space = createSpace(root, { name: '访客' });

  let destroyed = false;
  let trustedOrigin = null;
  let resizeObserver = null;
  let lastResize = '';
  const outbox = [];
  const pending = new Map();
  const completed = createIdempotencyCache();
  const unsubscribers = [];
  const abort = new AbortController();

  function postRaw(message, target) {
    if (!target || destroyed) return false;
    try {
      window.parent.postMessage(message, target);
      return true;
    } catch (error) {
      if (DEV) console.warn('[f11-embed] postMessage 失败', error);
      return false;
    }
  }

  function eventTarget() {
    if (trustedOrigin) return trustedOrigin;
    if (readyTarget && readyTarget !== '*') return readyTarget;
    return null;
  }

  function flushOutbox() {
    if (!trustedOrigin) return;
    while (outbox.length) postRaw(outbox.shift(), trustedOrigin);
  }

  function emitEvent(event, payload) {
    if (destroyed) return;
    const message = {
      type: MESSAGE_TYPES.event,
      protocol: PROTOCOL_VERSION,
      event,
      payload: sanitizeEventPayload(event, payload),
    };
    const target = eventTarget();
    if (target) postRaw(message, target);
    else if (outbox.length < MAX_OUTBOX) outbox.push(message);
  }

  function snapshotState() {
    return {
      ...space.getState(),
      theme: space.getTheme(),
      space: { id: spaceConfig.space.id, label: spaceConfig.space.label },
      scenes: [...sceneOrder],
    };
  }

  function sendReady() {
    if (!framed || destroyed) return;
    const state = space.getState();
    postRaw({
      type: MESSAGE_TYPES.ready,
      protocol: PROTOCOL_VERSION,
      // version 与 buildVersion 同值：前者是协议表的稳定字段名，后者与 /health 对齐。
      version: buildVersion,
      buildVersion,
      configHash,
      schemaVersion,
      space: {
        id: spaceConfig.space.id,
        label: spaceConfig.space.label,
        requested: params.requestedSpace,
        supported: params.spaceSupported,
      },
      scene: {
        id: state.sceneId,
        label: state.sceneLabel,
        requested: params.requestedScene,
        supported: params.sceneSupported,
      },
      scenes: [...sceneOrder],
      capabilities: [...COMMAND_METHODS],
      configUrl: false,
      state,
      theme: space.getTheme(),
    }, readyTarget);
  }

  function handleInit(init) {
    const mismatch = checkInitVersion(init, { buildVersion, configHash });
    if (mismatch) {
      emitEvent('error', mismatch);
      return;
    }
    if (init.configUrl != null && init.configUrl !== '') {
      if (configUrlInvalid(init.configUrl)) {
        emitEvent('error', {
          code: 'bad-config-url',
          message: 'configUrl 必须是 http(s) 或相对 URL',
          source: 'init',
        });
      } else {
        emitEvent('warning', {
          code: 'config-url-unsupported',
          message: 'configUrl 暂不支持：场景来自编译期登记，参数会保留但不加载外部配置',
          source: 'init',
        });
      }
    }

    const applied = [];
    if (init.theme != null) {
      try {
        space.setTheme(init.theme);
        applied.push('theme');
      } catch (error) {
        emitEvent('error', {
          code: 'bad-theme',
          message: error?.message || '主题 token 无效',
          source: 'init',
        });
      }
    }
    if (typeof init.name === 'string') {
      if (init.name !== space.getState()?.self?.name) {
        space.setName(init.name).catch(error => emitEvent('error', {
          ...serializeCommandError(error),
          source: 'init',
        }));
        applied.push('name');
      }
    }
    if (typeof init.scene === 'string' && init.scene) {
      if (!isSceneId(init.scene)) {
        emitEvent('error', { code: 'bad-scene', message: `未知场景 ${init.scene}`, source: 'init' });
      } else if (init.scene !== space.getState().sceneId) {
        space.switchScene(init.scene).catch(error => emitEvent('error', {
          ...serializeCommandError(error),
          source: 'init',
        }));
        applied.push('scene');
      }
    }
    emitEvent('init', {
      applied,
      configUrl: init.configUrl != null && init.configUrl !== '',
    });
  }

  async function execute(method, args) {
    switch (method) {
      case 'setName':
        return space.setName(args.name);
      case 'switchScene':
        return space.switchScene(args.sceneId);
      case 'setTheme':
        try {
          return space.setTheme(args);
        } catch (error) {
          const wrapped = new Error(error?.message || '主题 token 无效');
          wrapped.code = 'bad-theme';
          throw wrapped;
        }
      case 'teleport':
        return space.teleport(args);
      case 'getState':
        return snapshotState();
      default: {
        const error = new Error(`未知命令 ${method}`);
        error.code = 'unknown-method';
        throw error;
      }
    }
  }

  function makeResponse(id, ok, result, error) {
    const response = {
      type: MESSAGE_TYPES.response,
      protocol: PROTOCOL_VERSION,
      id,
      ok,
    };
    if (ok) response.result = result;
    else response.error = error;
    return response;
  }

  async function handleCommand(message) {
    const mismatch = protocolMismatch(message);
    if (mismatch) {
      const idInfo = normalizeMessageId(message?.id);
      if (idInfo.ok) postRaw(makeResponse(idInfo.value, false, null, mismatch), trustedOrigin);
      return;
    }

    const command = normalizeCommand(message);
    if (!command.ok) {
      if (command.replyable) {
        postRaw(makeResponse(command.id, false, null, command.error), trustedOrigin);
      }
      return;
    }

    const { id, key, method, args } = command;
    const cached = completed.get(key);
    if (cached) {
      // 同一个 id 的重试：回放第一次的响应，不重复执行副作用。
      postRaw(cached, trustedOrigin);
      return;
    }
    const inflight = pending.get(key);
    if (inflight) {
      inflight.then(response => {
        if (!destroyed) postRaw(response, trustedOrigin);
      });
      return;
    }

    if (method === 'destroy') {
      const response = makeResponse(id, true, { destroyed: true });
      completed.set(key, response);
      postRaw(response, trustedOrigin);
      queueMicrotask(() => destroy('command'));
      return;
    }

    const promise = execute(method, args).then(
      result => makeResponse(id, true, result),
      error => makeResponse(id, false, null, serializeCommandError(error)),
    );
    pending.set(key, promise);
    const response = await promise;
    pending.delete(key);
    if (destroyed) return;
    completed.set(key, response);
    postRaw(response, trustedOrigin);
  }

  function onMessage(event) {
    if (destroyed) return;
    // 只处理父窗口；同页 / 其他 frame / 顶层自聊都被挡住。
    if (!framed || event.source !== window.parent) return;
    if (!policy.allows(event.origin)) return;
    if (trustedOrigin && event.origin !== trustedOrigin) return;

    const parsed = parseParentMessage(event.data);
    if (parsed.kind === 'ignore') return;

    // 第一条合法消息锁定唯一父 origin；之后来自其他白名单 origin 的消息也忽略。
    trustedOrigin = event.origin;
    flushOutbox();
    if (parsed.kind === 'init') handleInit(parsed.message);
    else {
      handleCommand(parsed.message).catch(error => {
        if (DEV) console.warn('[f11-embed] command handler 异常', error);
      });
    }
  }

  function onPageHide() {
    destroy('pagehide');
  }

  function destroy() {
    if (destroyed) return false;
    destroyed = true;
    abort.abort();
    resizeObserver?.disconnect();
    resizeObserver = null;
    for (const unsubscribe of unsubscribers.splice(0)) {
      try {
        unsubscribe();
      } catch {
        // 已销毁的订阅本身是幂等的，忽略即可。
      }
    }
    outbox.length = 0;
    pending.clear();
    completed.clear();
    try {
      space.destroy();
    } catch (error) {
      if (DEV) console.warn('[f11-embed] space.destroy 失败', error);
    }
    if (activeEmbed === api) activeEmbed = null;
    return true;
  }

  function debugState() {
    return {
      protocol: PROTOCOL_VERSION,
      destroyed,
      framed,
      trustedOrigin,
      readyTarget,
      lockedOrigins: policy.locked,
      allowedOrigins: policy.origins,
      pending: pending.size,
      cached: completed.size,
      outbox: outbox.length,
      sdkListeners: unsubscribers.length,
      resizeObserving: Boolean(resizeObserver),
      spaceDestroyed: Boolean(space.getState()?.destroyed),
    };
  }

  const api = {
    get destroyed() {
      return destroyed;
    },
    getState: snapshotState,
    destroy,
    debug: debugState,
  };

  // SDK 事件 → f11:event。ready 由上面的 f11:ready 握手承载，不重复转发。
  for (const name of ['join', 'peers', 'interact', 'sceneChange', 'status', 'error']) {
    unsubscribers.push(space.on(name, payload => emitEvent(name, payload)));
  }

  window.addEventListener('message', onMessage, { signal: abort.signal });
  window.addEventListener('pagehide', onPageHide, { signal: abort.signal });

  if (typeof ResizeObserver === 'function') {
    resizeObserver = new ResizeObserver(entries => {
      if (destroyed) return;
      const rect = entries[0]?.contentRect;
      const width = Math.round(rect?.width ?? root.clientWidth);
      const height = Math.round(rect?.height ?? root.clientHeight);
      const key = `${width}x${height}`;
      if (!width || !height || key === lastResize) return;
      lastResize = key;
      emitEvent('resize', { width, height, dpr: window.devicePixelRatio });
    });
    resizeObserver.observe(root);
  }

  // 先发 ready（协议层就绪），再应用 URL 的初始场景与参数 warning：
  // 单机切换是同步的，先切会让 sceneChange 早于 ready，宿主解析顺序不稳定。
  sendReady();
  if (params.sceneSupported && params.scene !== space.getState().sceneId) {
    space.switchScene(params.scene).catch(error => emitEvent('error', {
      ...serializeCommandError(error),
      source: 'url-scene',
    }));
  }
  for (const warning of params.warnings) emitEvent('warning', warning);
  if (DEV) window.__f11Embed = api;
  activeEmbed = api;
  return api;
}

// embed.html 的模块入口：只有作为 iframe 打开，或显式 ?embed=1 时才挂载 SDK。
// 顶层直接打开 embed.html 时显示宿主示例（内联脚本负责），不加载 3D 运行时。
if (isBrowser) {
  const params = parseEmbedParams(window.location.search, {
    selfOrigin: window.location.origin,
    sceneIds: sceneOrder,
    defaultScene: spaceConfig.space.defaultScene,
    spaceIds: [spaceConfig.space.id],
    defaultSpace: spaceConfig.space.id,
  });
  if (isFramed || params.embed) {
    mountEmbed({ params }).catch(error => {
      console.error('[f11-embed] 初始化失败', error);
      if (isFramed) {
        try {
          // 初始化失败时连 ready 都发不出去；尽力通知任意父窗口一个可读错误。
          window.parent.postMessage({
            type: MESSAGE_TYPES.event,
            protocol: PROTOCOL_VERSION,
            event: 'error',
            payload: {
              code: 'embed-init-failed',
              message: String(error?.message || error),
            },
          }, '*');
        } catch {
          // 父窗口已销毁等情况，忽略。
        }
      }
    });
  }
}