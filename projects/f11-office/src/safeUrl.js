// logo URL 的唯一安全规则（S3a）。
//
// validator（启动期配置校验）与 theme.js（运行期 options.theme / setTheme）
// 必须用同一份判断：两边规则不一致时，校验通过的配置仍可能在 createSpace
// 里抛错，页面会停在入口隐藏、3D 未启动的状态。
//
// 规则（零依赖，浏览器与 Node 通用）：
//   - 只接受字符串，长度 1..2048；
//   - 拒绝控制字符、空白、引号、尖括号、反引号与反斜杠；
//   - 拒绝协议相对地址 `//host`（会指向外部主机）；
//   - 显式 scheme 只允许 http / https；
//   - 相对路径必须以 `/` 开头，或由 `[\w.-]+` 段组成；
//   - 拒绝 `.` / `..` 路径段，避免把徽标指向任意上级目录。
export const LOGO_URL_MAX_LENGTH = 2048;

const UNSAFE_CHARS = /[\u0000-\u001f\u007f\s"'<>`\\]/;
const SAFE_SCHEME = /^https?$/i;
const SCHEME = /^([a-z][a-z0-9+.-]*):/i;
const RELATIVE_SEGMENTS = /^[\w.-]+(\/[\w.-]+)*$/;

function hasTraversalSegment(value) {
  // 只看路径部分：`https://host/a/../b` 同样不允许，避免徽标请求被引到
  // 意料之外的路径。查询串 / 片段里的 `..` 不构成路径穿越，不在此列。
  const withoutScheme = value.replace(SCHEME, '');
  const path = withoutScheme.split(/[?#]/, 1)[0];
  return path.split('/').some(segment => segment === '.' || segment === '..');
}

export function isSafeLogoUrl(value) {
  if (typeof value !== 'string' || value.length === 0) return false;
  if (value.length > LOGO_URL_MAX_LENGTH) return false;
  if (UNSAFE_CHARS.test(value)) return false;
  if (value.startsWith('//')) return false;
  if (hasTraversalSegment(value)) return false;
  const scheme = SCHEME.exec(value);
  if (scheme) return SAFE_SCHEME.test(scheme[1]);
  return value.startsWith('/') || RELATIVE_SEGMENTS.test(value);
}
