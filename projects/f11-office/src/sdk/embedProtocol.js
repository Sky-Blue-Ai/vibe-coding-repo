// S2c iframe 宿主的纯协议层。
//
// 这一层不碰 DOM / postMessage / Three.js：URL 参数解析、origin 白名单、
// 消息结构校验、版本握手与幂等缓存都是纯函数，`node --test` 可以直接覆盖。
// 真正的 postMessage 收发与 SDK 生命周期在 embed.js。
//
// 安全边界（与 embed.js 配合）：
//   1. 只处理 window.parent 发来的消息（由 embed.js 检查 event.source）；
//   2. 只接受白名单 origin（createOriginPolicy）；
//   3. 每条消息都先过结构校验，畸形输入返回可读错误而不是抛异常；
//   4. 命令参数只取白名单字段，主题 / 名字 / 场景最终仍由 SDK 再校验一遍。

export const PROTOCOL_VERSION = 1;

export const MESSAGE_TYPES = Object.freeze({
  init: 'f11:init',
  command: 'f11:command',
  ready: 'f11:ready',
  event: 'f11:event',
  response: 'f11:response',
});

// destroy 不在 S2c 命令表的最小集里，但宿主移除 iframe 前需要能主动清理；
// 它和 getState 一样是无副作用 / 幂等命令。
export const COMMAND_METHODS = Object.freeze([
  'setName', 'switchScene', 'setTheme', 'teleport', 'getState', 'destroy',
]);

export const DEFAULT_SPACE_ID = 'f11-office';
export const DEFAULT_SCENE_ID = 'office';
export const MAX_MESSAGE_ID_LENGTH = 128;
export const MAX_ALLOWED_ORIGINS = 16;
export const MAX_CACHED_RESPONSES = 100;

// 只接受 http(s) origin。file:// / data: / sandbox iframe 的 "null" 一律不进入
// 白名单：它们无法作为可靠的宿主 origin，也容易被其他窗口伪造。
const ORIGIN_PROTOCOLS = new Set(['http:', 'https:']);
const SPACE_ALIASES = Object.freeze({ office: DEFAULT_SPACE_ID });

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

// "https://example.com/path" → "https://example.com"；非法 / 通配 / null 返回 ''。
export function normalizeOrigin(value) {
  if (typeof value !== 'string') return '';
  const text = value.trim();
  if (!text || text === '*' || text === 'null') return '';
  let url;
  try {
    url = new URL(text);
  } catch {
    return '';
  }
  if (!url.hostname || url.hostname.includes('*')) return '';
  return ORIGIN_PROTOCOLS.has(url.protocol) ? url.origin : '';
}

// 支持逗号 / 空白分隔（URL 参数常见写法）或数组；去重并限制数量，
// 避免过长 query 造成无意义的比较成本。
export function parseOriginList(raw, { limit = MAX_ALLOWED_ORIGINS } = {}) {
  const parts = Array.isArray(raw) ? raw : typeof raw === 'string' ? [raw] : [];
  const origins = [];
  for (const part of parts) {
    if (typeof part !== 'string') continue;
    for (const token of part.split(/[,\s]+/)) {
      const origin = normalizeOrigin(token);
      if (!origin || origins.includes(origin)) continue;
      origins.push(origin);
      if (origins.length >= limit) return origins;
    }
  }
  return origins;
}

// lock 非空时表示部署方在页面加载前写入了权威白名单（window.F11_EMBED_ALLOWED_ORIGINS）：
// 此时 URL 里的 origin 参数只能被忽略，不能借 URL 扩大授权。
export function createOriginPolicy({ selfOrigin = '', allow = [], lock = [] } = {}) {
  const self = normalizeOrigin(selfOrigin);
  const locked = parseOriginList(lock);
  const requested = parseOriginList(allow);
  const source = locked.length ? locked : requested;
  const origins = new Set();
  if (self) origins.add(self);
  for (const origin of source) origins.add(origin);
  return Object.freeze({
    selfOrigin: self,
    locked: locked.length > 0,
    origins: [...origins],
    allows(origin) {
      return typeof origin === 'string' && origins.has(origin);
    },
  });
}

// embed.html 从 URL 读取 space / scene / origin，并给出「请求值」与「实际值」。
// 非法 scene / space 不阻塞加载：回退默认值，同时生成可读 warning 事件。
export function parseEmbedParams(search = '', {
  selfOrigin = '',
  sceneIds = [],
  defaultScene = DEFAULT_SCENE_ID,
  spaceIds = [DEFAULT_SPACE_ID],
  defaultSpace = DEFAULT_SPACE_ID,
} = {}) {
  const params = new URLSearchParams(typeof search === 'string' ? search : '');
  const requestedSpace = (params.get('space') ?? '').trim();
  const resolvedSpace = requestedSpace ? SPACE_ALIASES[requestedSpace] ?? requestedSpace : defaultSpace;
  const spaceSupported = resolvedSpace === defaultSpace || spaceIds.includes(resolvedSpace);

  const requestedScene = (params.get('scene') ?? '').trim();
  const scene = requestedScene || defaultScene;
  const sceneSupported = !requestedScene || sceneIds.includes(requestedScene);

  const warnings = [];
  if (requestedSpace && !spaceSupported) {
    warnings.push({
      code: 'unknown-space',
      message: `未知空间 ${requestedSpace}，已回退 ${defaultSpace}`,
    });
  }
  if (requestedScene && !sceneSupported) {
    warnings.push({
      code: 'bad-scene',
      message: `未知场景 ${requestedScene}，已回退 ${defaultScene}`,
    });
  }

  return {
    space: spaceSupported ? resolvedSpace : defaultSpace,
    requestedSpace,
    spaceSupported,
    scene: sceneSupported ? scene : defaultScene,
    requestedScene,
    sceneSupported,
    allowedOrigins: [
      ...parseOriginList(params.get('origin')),
      ...parseOriginList(params.get('allowedOrigins')),
    ],
    embed: params.has('embed'),
    test: params.has('test'),
    selfOrigin,
    warnings,
  };
}

// 父 → iframe 只认识 init / command；其他 f11:* 或任意对象静默忽略。
export function parseParentMessage(data) {
  if (!isPlainObject(data)) return { kind: 'ignore' };
  if (data.type === MESSAGE_TYPES.init) return { kind: 'init', message: data };
  if (data.type === MESSAGE_TYPES.command) return { kind: 'command', message: data };
  return { kind: 'ignore' };
}

// protocol 字段可选；带了就必须严格等于 PROTOCOL_VERSION（数字）。
export function protocolMismatch(message) {
  if (!isPlainObject(message) || message.protocol == null) return null;
  if (message.protocol === PROTOCOL_VERSION) return null;
  return {
    code: 'protocol-mismatch',
    message: `协议版本不一致：期望 ${PROTOCOL_VERSION}，收到 ${String(message.protocol)}`,
    expected: PROTOCOL_VERSION,
    received: message.protocol,
  };
}

// f11:ready 已经广播 version / configHash；宿主可选地在 init 里回显期望值，
// iframe 比对失败时拒绝应用 init 并回 version-mismatch / config-mismatch。
export function checkInitVersion(init, { buildVersion = '', configHash = '' } = {}) {
  const protocol = protocolMismatch(init);
  if (protocol) return protocol;
  if (typeof init?.buildVersion === 'string' && buildVersion
    && init.buildVersion !== buildVersion) {
    return {
      code: 'version-mismatch',
      message: `版本不一致：iframe ${buildVersion}，宿主期望 ${init.buildVersion}`,
      expected: buildVersion,
      received: init.buildVersion,
    };
  }
  if (typeof init?.configHash === 'string' && configHash
    && init.configHash !== configHash) {
    return {
      code: 'config-mismatch',
      message: `配置指纹不一致：iframe ${configHash}，宿主期望 ${init.configHash}`,
      expected: configHash,
      received: init.configHash,
    };
  }
  return null;
}

// 幂等 id 必须是有限数字或 1..128 字符的非空字符串。返回稳定的 Map key。
export function normalizeMessageId(id) {
  if (typeof id === 'number' && Number.isFinite(id)) {
    return { ok: true, key: `n:${id}`, value: id };
  }
  if (typeof id === 'string' && id.trim().length > 0 && id.length <= MAX_MESSAGE_ID_LENGTH) {
    return { ok: true, key: `s:${id}`, value: id };
  }
  return { ok: false };
}

function argError(message) {
  return { code: 'bad-args', message };
}

// 校验 f11:command 的 id / method / args。参数只取白名单字段，未知字段丢弃。
// 返回 { ok, replyable, id, key, method, args } 或 { ok:false, replyable, error }。
// replyable=false 时无法安全关联响应（例如 id 非法），调用方应静默忽略。
export function normalizeCommand(message) {
  if (!isPlainObject(message)) {
    return {
      ok: false,
      replyable: false,
      error: { code: 'bad-message', message: 'f11:command 必须是对象' },
    };
  }
  const idInfo = normalizeMessageId(message.id);
  if (!idInfo.ok) {
    return {
      ok: false,
      replyable: false,
      error: {
        code: 'bad-id',
        message: `f11:command 需要字符串或有限数字 id（字符串最多 ${MAX_MESSAGE_ID_LENGTH} 字符）`,
      },
    };
  }
  const { method } = message;
  if (typeof method !== 'string' || !COMMAND_METHODS.includes(method)) {
    return {
      ok: false,
      replyable: true,
      id: idInfo.value,
      key: idInfo.key,
      method: typeof method === 'string' ? method : '',
      error: { code: 'unknown-method', message: `未知命令 ${String(method)}` },
    };
  }

  const args = message.args;
  let normalized;
  switch (method) {
    case 'setName': {
      const name = typeof args === 'string'
        ? args
        : isPlainObject(args) ? args.name : undefined;
      if (typeof name !== 'string') return fail(argError('setName 需要 { name: string }'));
      normalized = { name };
      break;
    }
    case 'switchScene': {
      const sceneId = typeof args === 'string'
        ? args
        : isPlainObject(args) ? args.sceneId : undefined;
      if (typeof sceneId !== 'string' || !sceneId) {
        return fail(argError('switchScene 需要 { sceneId: string }'));
      }
      normalized = { sceneId };
      break;
    }
    case 'setTheme': {
      if (!isPlainObject(args)) return fail(argError('setTheme 需要主题 patch 对象'));
      normalized = args;
      break;
    }
    case 'teleport': {
      if (!isPlainObject(args)) return fail(argError('teleport 需要 { sceneId?, x, z }'));
      if (!Number.isFinite(args.x) || !Number.isFinite(args.z)) {
        return fail(argError('teleport 的 x / z 必须是有限数字'));
      }
      if (args.sceneId != null && typeof args.sceneId !== 'string') {
        return fail(argError('teleport.sceneId 必须是字符串'));
      }
      normalized = { sceneId: args.sceneId, x: args.x, z: args.z };
      break;
    }
    case 'getState':
    case 'destroy':
      normalized = {};
      break;
    default:
      return fail(argError(`未知命令 ${method}`));
  }

  return {
    ok: true,
    replyable: true,
    id: idInfo.value,
    key: idInfo.key,
    method,
    args: normalized,
  };

  function fail(error) {
    return {
      ok: false,
      replyable: true,
      id: idInfo.value,
      key: idInfo.key,
      method,
      error,
    };
  }
}

// 固定容量的响应缓存：同一个 id 重发时直接回放，保证副作用只执行一次。
// Map 的插入顺序就是淘汰顺序（最旧先出）。
export function createIdempotencyCache(limit = MAX_CACHED_RESPONSES) {
  const entries = new Map();
  return {
    has(key) {
      return entries.has(key);
    },
    get(key) {
      return entries.get(key);
    },
    set(key, value) {
      if (entries.has(key)) entries.delete(key);
      else if (entries.size >= limit) entries.delete(entries.keys().next().value);
      entries.set(key, value);
    },
    clear() {
      entries.clear();
    },
    get size() {
      return entries.size;
    },
  };
}

// SDK 的 Error.code 是命令失败的可读标识；没有 code 的异常统一 command-failed。
export function serializeCommandError(error) {
  const code = typeof error?.code === 'string' && error.code ? error.code : 'command-failed';
  const message = typeof error?.message === 'string' && error.message ? error.message : code;
  return { code, message };
}

// error 事件的 cause（浏览器 Error 对象）不保证可结构化克隆，也会泄露内部细节；
// 只转发 code / message / reason。其他 SDK 事件负载本身是纯数据，原样转发。
export function sanitizeEventPayload(event, payload) {
  if (event !== 'error') return payload;
  const source = isPlainObject(payload) ? payload : {};
  const result = {
    code: typeof source.code === 'string' && source.code ? source.code : 'error',
    message: typeof source.message === 'string' && source.message ? source.message : '未知错误',
  };
  if (typeof source.reason === 'string' && source.reason) result.reason = source.reason;
  if (typeof source.source === 'string' && source.source) result.source = source.source;
  return result;
}