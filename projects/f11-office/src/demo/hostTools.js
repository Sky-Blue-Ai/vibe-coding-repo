// S5 客户演示页的纯函数层：URL / 接入片段 / 事件摘要 / 主题预设。
//
// 不依赖 DOM、Three.js 或构建工具，`node --test` 可以直接覆盖；
// 真正的 iframe 创建与 postMessage 收发在 hostDemo.js。

export const DEFAULT_SPACE_ID = 'f11-office';
export const DEFAULT_SCENE_ID = 'showroom';
export const CROSS_ORIGIN_PLACEHOLDER = 'https://your-site.example';

// 与 config/scenes/showroom.json 的 space.theme 对齐的默认主题；
// 另外两套用于演示 setTheme 不改场景、不刷新页面即可换品牌 / 主色。
export const THEME_PRESETS = Object.freeze([
  Object.freeze({
    id: 'wood',
    label: '展厅原木',
    theme: Object.freeze({
      brand: Object.freeze({ name: 'F11 设计周', logoText: 'F11' }),
      palette: Object.freeze({
        accent: '#b4552f',
        background: '#f4efe6',
        surface: '#fffaf0',
        text: '#2c2620',
      }),
    }),
  }),
  Object.freeze({
    id: 'blue',
    label: '科技蓝',
    theme: Object.freeze({
      brand: Object.freeze({ name: 'F11 蓝海', logoText: 'F11' }),
      palette: Object.freeze({
        accent: '#2563eb',
        background: '#eef4ff',
        surface: '#ffffff',
        text: '#172033',
      }),
    }),
  }),
  Object.freeze({
    id: 'night',
    label: '夜展霓虹',
    theme: Object.freeze({
      brand: Object.freeze({ name: 'F11 夜展', logoText: 'F11' }),
      palette: Object.freeze({
        accent: '#ff2d95',
        background: '#16131c',
        surface: '#241f2c',
        text: '#f5eaff',
      }),
    }),
  }),
]);

export function cloneTheme(theme) {
  return {
    brand: { ...(theme?.brand ?? {}) },
    palette: { ...(theme?.palette ?? {}) },
  };
}

export function defaultTheme() {
  return cloneTheme(THEME_PRESETS[0].theme);
}

export function withAccent(theme, accent) {
  return {
    brand: { ...(theme?.brand ?? {}) },
    palette: { ...(theme?.palette ?? {}), accent },
  };
}

// 构造 embed.html 的地址。baseUrl 可以是 demo.html / 任意宿主页地址；
// origin 只在跨域场景传入（部署方也可以换成 F11_EMBED_ALLOWED_ORIGINS 锁定）。
export function buildEmbedUrl(baseUrl, {
  space = DEFAULT_SPACE_ID,
  scene = DEFAULT_SCENE_ID,
  origin = '',
} = {}) {
  const url = new URL('embed.html', baseUrl);
  url.searchParams.set('embed', '1');
  url.searchParams.set('space', space);
  url.searchParams.set('scene', scene);
  if (origin) url.searchParams.set('origin', origin);
  return url.href;
}

function scriptSafeJson(value) {
  // `</script>` 会把宿主页的经典脚本提前闭合；JSON 里的 `<` 统一转义。
  return JSON.stringify(value ?? {}).replace(/</g, '\\u003c');
}

// 可直接粘贴进空白 HTML 的最小接入片段。iframe 由 JS 创建，监听器先挂再设
// src，避免同源缓存命中时 ready 早于监听器。
//   mode = 'same'  ：iframe URL 不带 origin，要求宿主与 embed.html 同源；
//   mode = 'cross' ：运行时把 location.origin 写进 origin 参数，可从任意
//                    http(s) 宿主跨域嵌入（file:// 的 null origin 不支持）。
export function buildHostSnippet({ embedUrl, theme, mode = 'same' }) {
  const urlLiteral = scriptSafeJson(embedUrl);
  const themeLiteral = scriptSafeJson(theme);
  const comment = mode === 'cross'
    ? '<!-- 跨域嵌入：origin 参数使用宿主页面的 location.origin；部署方若锁定白名单，请把该 origin 加进 F11_EMBED_ALLOWED_ORIGINS。 -->'
    : '<!-- 同源嵌入：宿主页与 embed.html 必须同源；跨域请改用「跨域」片段。 -->';
  const originLine = mode === 'cross'
    ? "  url.searchParams.set('origin', location.origin); // 必须是 http(s) 页面\n"
    : '';
  return `${comment}
<div id="f11-mount"></div>
<script>
  const url = new URL(${urlLiteral});
${originLine}  const theme = ${themeLiteral};
  const frame = document.createElement('iframe');
  frame.title = 'F11 展厅';
  frame.allow = 'fullscreen';
  frame.style.cssText = 'width:100%;height:640px;border:0;border-radius:16px';
  document.getElementById('f11-mount').appendChild(frame);
  const embedOrigin = url.origin;
  window.addEventListener('message', event => {
    if (event.source !== frame.contentWindow || event.origin !== embedOrigin) return;
    const message = event.data || {};
    if (message.type === 'f11:ready') {
      frame.contentWindow.postMessage({ type: 'f11:init', protocol: 1, name: '访客', theme }, embedOrigin);
    }
    if (message.type === 'f11:event') console.log('[f11]', message.event, message.payload);
  });
  frame.src = url.href;
</script>`;
}

export function formatJson(value, max = 180) {
  if (value == null) return '';
  try {
    const text = typeof value === 'string' ? value : JSON.stringify(value);
    if (!text) return String(value);
    return text.length > max ? `${text.slice(0, max)}…` : text;
  } catch {
    return String(value);
  }
}

function stateSummary(state) {
  if (!state || typeof state !== 'object' || Array.isArray(state)) return '';
  return Object.entries(state)
    .map(([key, value]) => `${key}=${value}`)
    .join(' · ');
}

// 事件 → 日志面板的标题 / 细节。未知事件也保留可读输出，方便宿主调试。
export function summarizeEvent(event, payload) {
  const data = payload && typeof payload === 'object' ? payload : {};
  switch (event) {
    case 'join':
      return {
        title: `join · ${data.name || '访客'}`,
        detail: [data.sceneId ? `场景 ${data.sceneId}` : '', data.sessionId ? `session ${String(data.sessionId).slice(0, 8)}` : '']
          .filter(Boolean).join(' · '),
      };
    case 'interact':
      return {
        title: `interact · ${data.objectId || '?'} · ${data.action || data.event || '操作'}`,
        detail: [stateSummary(data.state), data.sceneId].filter(Boolean).join(' · '),
      };
    case 'sceneChange':
      return {
        title: `sceneChange · ${data.label || data.sceneId || '场景'}`,
        detail: data.sceneId ? `sceneId=${data.sceneId}` : '',
      };
    case 'status':
      return {
        title: `status · ${data.text || ''}`,
        detail: typeof data.online === 'boolean' ? `online=${data.online}` : '',
      };
    case 'peers': {
      const peers = Array.isArray(data.peers) ? data.peers : [];
      return {
        title: `peers · ${peers.length} 人`,
        detail: peers.map(peer => peer.name).filter(Boolean).join('、'),
      };
    }
    case 'error':
    case 'warning':
      return {
        title: `${event} · ${data.code || ''}`,
        detail: data.message || '',
      };
    case 'init':
      return {
        title: `init · ${Array.isArray(data.applied) && data.applied.length ? data.applied.join(', ') : '无变化'}`,
        detail: data.configUrl ? 'configUrl 已忽略' : '',
      };
    default:
      return { title: event, detail: formatJson(data) };
  }
}