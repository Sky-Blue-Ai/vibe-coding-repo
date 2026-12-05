// 主题 token 的解析与应用（S3a）。
//
// 设计约束：
//   - 客户配置只允许写品牌文字、logo URL 与 4 个 hex 色值；渲染时文字一律走
//     textContent，颜色一律写进固定的 CSS 自定义属性，绝不把配置拼进
//     innerHTML / cssText，避免客户配置成为 XSS / CSS 注入面。
//   - 3D 侧只把 accent 应用到登记过的共享材质（LED、展位高亮、角色光环等），
//     不遍历场景图按名字改材质，避免误伤用户几何。
//   - 运行时 setTheme() 只改 token，不重建场景；CSS 变量即时生效，材质颜色
//     下一帧即生效。

export const THEME_CSS_VARIABLES = Object.freeze([
  '--f11-accent',
  '--f11-background',
  '--f11-surface',
  '--f11-text',
]);

export const DEFAULT_THEME = Object.freeze({
  brand: Object.freeze({ name: 'Vibe Coding', logoText: 'VIBE', logoUrl: '' }),
  palette: Object.freeze({
    accent: '#168673',
    background: '#eef3ed',
    surface: '#fafbf3',
    text: '#24302f',
  }),
});

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;
const PALETTE_KEYS = ['accent', 'background', 'surface', 'text'];
const BRAND_KEYS = ['name', 'logoText', 'logoUrl', 'logoImage', 'fontFamily'];
const THEME_KEYS = ['brand', 'palette'];

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

// logo URL 只接受相对路径或 http(s) 绝对地址；拒绝 javascript:/data: 等
// 可能被复用到其它上下文的 scheme，也拒绝引号、尖括号、空白与控制字符。
export function isSafeLogoUrl(value) {
  if (typeof value !== 'string' || value.length === 0) return false;
  if (value.length > 2048) return false;
  if (/[\u0000-\u001f\u007f\s"'<>`\\]/.test(value)) return false;
  if (value.startsWith('//')) return false; // 协议相对 URL 会指向外部主机
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(value);
  if (scheme) return /^https?$/i.test(scheme[1]);
  return value.startsWith('/') || /^[\w.-]+(\/[\w.-]+)*$/.test(value);
}

function readBrand(baseBrand, patch, label) {
  const brand = { ...baseBrand };
  if (patch == null) return brand;
  if (!isPlainObject(patch)) throw new TypeError(`${label}.brand 必须是对象`);
  for (const [key, value] of Object.entries(patch)) {
    if (!BRAND_KEYS.includes(key)) throw new TypeError(`未知主题字段 ${label}.brand.${key}`);
    if (value == null) continue;
    if (typeof value !== 'string') throw new TypeError(`${label}.brand.${key} 必须是字符串`);
    if (key === 'logoUrl' && value !== '' && !isSafeLogoUrl(value)) {
      throw new TypeError(`${label}.brand.logoUrl 只接受 http(s) 或相对路径，收到 ${JSON.stringify(value)}`);
    }
    brand[key] = value;
  }
  return brand;
}

function readPalette(basePalette, patch, label) {
  const palette = { ...basePalette };
  if (patch == null) return palette;
  if (!isPlainObject(patch)) throw new TypeError(`${label}.palette 必须是对象`);
  for (const [key, value] of Object.entries(patch)) {
    if (!PALETTE_KEYS.includes(key)) throw new TypeError(`未知主题字段 ${label}.palette.${key}`);
    if (typeof value !== 'string' || !HEX_COLOR.test(value)) {
      throw new TypeError(`${label}.palette.${key} 必须是 6 位 hex 颜色，收到 ${JSON.stringify(value)}`);
    }
    palette[key] = value;
  }
  return palette;
}

// 用 patch 覆盖 base，返回一份独立、已校验的 token。运行时 setTheme 与
// 创建时的 options.theme 共用这一条路径。
export function resolveTheme(base = DEFAULT_THEME, patch = {}, label = 'theme') {
  if (!isPlainObject(patch)) throw new TypeError(`${label} 必须是对象`);
  for (const key of Object.keys(patch)) {
    if (!THEME_KEYS.includes(key)) throw new TypeError(`未知主题字段 ${label}.${key}`);
  }
  return {
    brand: readBrand({ ...DEFAULT_THEME.brand, ...base.brand }, patch.brand, label),
    palette: readPalette({ ...DEFAULT_THEME.palette, ...base.palette }, patch.palette, label),
  };
}

export function cloneTheme(theme) {
  return {
    brand: { ...theme.brand },
    palette: { ...theme.palette },
  };
}

export function themeCssVariables(theme) {
  return {
    '--f11-accent': theme.palette.accent,
    '--f11-background': theme.palette.background,
    '--f11-surface': theme.palette.surface,
    '--f11-text': theme.palette.text,
  };
}

// 登记跟随 accent 的 3D 材质。office.js 的 LED、家具 builder 的展位高亮 /
// 自助屏都通过这里加入；材质是模块级共享对象，切换主题不需要重建场景。
const accentMaterials = new Set();

export function registerAccentMaterial(material) {
  if (material?.color) accentMaterials.add(material);
  return material;
}

export function accentMaterialCount() {
  return accentMaterials.size;
}

export function applyAccentColor(color) {
  if (typeof color !== 'string' || !HEX_COLOR.test(color)) {
    throw new TypeError(`accent 颜色必须是 6 位 hex，收到 ${JSON.stringify(color)}`);
  }
  for (const material of accentMaterials) {
    material.color.set(color);
    // 带自发光的材质（展位灯带 / 自助屏）同步更新 emissive，避免高光还是旧色。
    if (material.emissive) material.emissive.set(color);
  }
  return color;
}

function setVar(target, name, value) {
  if (target?.style?.setProperty) target.style.setProperty(name, value);
}

// 记录创建前的内联变量值，destroy 时恢复，避免嵌入式实例污染宿主页面。
export function captureThemeStyle(root) {
  const targets = [root, root?.ownerDocument?.documentElement].filter(Boolean);
  return targets.map(target => ({
    target,
    values: Object.fromEntries(THEME_CSS_VARIABLES.map(name => [name, target.style.getPropertyValue(name)])),
  }));
}

export function restoreThemeStyle(snapshot) {
  for (const { target, values } of snapshot ?? []) {
    for (const [name, value] of Object.entries(values)) {
      if (value) target.style.setProperty(name, value);
      else target.style.removeProperty(name);
    }
  }
}

// 应用 CSS token 与品牌文字。返回传入的 theme，方便链式调用。
export function applyTheme(root, theme) {
  if (!root?.style) throw new TypeError('applyTheme(root, theme) 需要 DOM 根元素');
  const document = root.ownerDocument ?? globalThis.document;
  const variables = themeCssVariables(theme);
  for (const [name, value] of Object.entries(variables)) {
    setVar(root, name, value);
    setVar(document?.documentElement, name, value);
  }

  const logoImage = root.querySelector?.('#brand-logo');
  const logoText = root.querySelector?.('#brand-logo-text');
  const brandName = root.querySelector?.('#brand-name');
  const safeLogo = isSafeLogoUrl(theme.brand.logoUrl) ? theme.brand.logoUrl : '';
  if (logoImage) {
    if (safeLogo) {
      logoImage.src = safeLogo;
      logoImage.alt = theme.brand.name ? `${theme.brand.name} logo` : 'brand logo';
      logoImage.hidden = false;
    } else {
      logoImage.removeAttribute?.('src');
      logoImage.alt = '';
      logoImage.hidden = true;
    }
  }
  if (logoText) {
    logoText.textContent = theme.brand.logoText || theme.brand.name || '';
    logoText.hidden = Boolean(safeLogo);
  }
  if (brandName) brandName.textContent = theme.brand.name || '';

  const meta = document?.querySelector?.('meta[name="theme-color"]');
  meta?.setAttribute('content', theme.palette.background);
  if (root.dataset) root.dataset.f11Theme = theme.brand.name || '';
  return theme;
}