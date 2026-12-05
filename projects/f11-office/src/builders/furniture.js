// 通用家具 / 展位注册表（S3a）。
//
// build: 'zones' 的区域不再写死几何：zones[].furniture[] 里的每个 item 按
// kind 查表生成。所有尺寸 / 位置 / 朝向 / 文案都来自配置；未知 kind 在构建期
// 直接抛错，并指出 zone id 与数组索引。
//
// 性能约定：
//   - 基础几何体（单位 box / rounded box / cylinder / sphere / cone / plane）
//     模块级复用，网格只做 scale，不按家具新建 BufferGeometry；
//   - 基础材质按「颜色 + 参数」缓存，同色家具共用材质；zones.js 最后按材质
//     合并静态网格，新增家具通常只增加极少量 draw call；
//   - 花盆叶片用 InstancedMesh（一次 draw call），文字牌纹理按内容缓存。
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { registerAccentMaterial } from './theme.js';

const materialCache = new Map();
// 所有标准材质（含构建期按 item.color 新建的颜色）都进这个集合，供
// disposeScene 跳过；zonesShared.materials 直接引用同一个 Set。
const furnitureMaterials = new Set();

// 影响外观的材质参数都必须进缓存键：只按颜色缓存会把「同色不同参数」的
// 材质错误复用（例如给某个展位单独设 emissiveIntensity / 透明，结果整组
// 同色家具一起变化）。
const MATERIAL_OPTION_KEYS = [
  'roughness', 'metalness', 'emissive', 'emissiveIntensity',
  'transparent', 'opacity', 'side', 'flatShading',
];

function materialCacheKey(color, options) {
  return [color, ...MATERIAL_OPTION_KEYS.map(key => options[key] ?? '')].join('|');
}

export function standard(color, options = {}) {
  const key = materialCacheKey(color, options);
  let material = materialCache.get(key);
  if (!material) {
    material = new THREE.MeshStandardMaterial({ color, roughness: .82, ...options });
    materialCache.set(key, material);
    furnitureMaterials.add(material);
  }
  return material;
}

const surfaces = {
  frame: standard('#303d40', { metalness: .6, roughness: .38 }),
  trim: standard('#9a8064', { metalness: .55, roughness: .4 }),
  wood: standard('#d7b49e', { roughness: .55 }),
  counter: standard('#c8a887', { roughness: .6 }),
  counterTop: standard('#ebe4d6', { roughness: .42 }),
  fabric: standard('#93a8a2', { roughness: .92 }),
  fabricDark: standard('#6f8580', { roughness: .92 }),
  cushion: standard('#b7a289', { roughness: .9 }),
  chrome: standard('#9eaaaa', { metalness: .8, roughness: .27 }),
  fridge: standard('#e4e7e3', { metalness: .28, roughness: .34 }),
  paper: standard('#efe8d8', { roughness: .88 }),
  dark: standard('#263033', { roughness: .55 }),
  soil: standard('#342b23', { roughness: .95 }),
  leaf: standard('#5c7e50', { roughness: .58 }),
  green: standard('#456f47', { roughness: .52 }),
  stone: standard('#c8c0b2', { roughness: .8 }),
  warm: standard('#f0d8a8', { roughness: .7 }),
};
const leafMaterial = standard('#ffffff', { roughness: .58 });

// 跟 accent 走的共享材质：展位顶灯带、kiosk 屏、展架重点条。
const accentMaterial = registerAccentMaterial(standard('#168673', {
  emissive: '#168673', emissiveIntensity: .32, roughness: .42,
}));

const unitBox = new THREE.BoxGeometry();
const unitRounded = new RoundedBoxGeometry(1, 1, 1, 2, .08);
const unitCylinder = new THREE.CylinderGeometry(.5, .5, 1, 16);
const unitSphere = new THREE.SphereGeometry(.5, 10, 7);
const unitCone = new THREE.ConeGeometry(.5, 1, 20);
const unitPlane = new THREE.PlaneGeometry(1, 1);

export const furnitureShared = {
  materials: furnitureMaterials,
  geometries: new Set([unitBox, unitRounded, unitCylinder, unitSphere, unitCone, unitPlane]),
  textures: new Set(),
};

function number(value, fallback) {
  return Number.isFinite(value) ? value : fallback;
}

function solid(parent, geometry, material, x, y, z) {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

function box(parent, material, x, y, z, width, height, depth, rounded = false) {
  const mesh = solid(parent, rounded ? unitRounded : unitBox, material, x, y, z);
  mesh.scale.set(width, height, depth);
  return mesh;
}

function cylinder(parent, material, x, y, z, radius, height) {
  const mesh = solid(parent, unitCylinder, material, x, y, z);
  mesh.scale.set(radius * 2, height, radius * 2);
  return mesh;
}

// 文字贴图按内容缓存（LRU），纹理进入 furnitureShared.textures（跨场景复用）。
// 上限避免宿主用大量不同文案把 CanvasTexture / GPU 纹理解放不了的情况。
const TEXT_TEXTURE_CACHE_LIMIT = 64;
const TEXT_MAX_LENGTH = 120;
const TEXT_LINE_LENGTH = 12;
const TEXT_MAX_LINES = 2;
const textTextures = new Map();

const segmenter = typeof Intl !== 'undefined' && Intl.Segmenter
  ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
  : null;

// 按用户可见字符切分：Array.from 处理代理对，Intl.Segmenter 再处理组合 emoji /
// 变体选择符，避免把 emoji 或带声调的字符从中间截断。
function graphemes(text) {
  const value = String(text);
  if (segmenter) return [...segmenter.segment(value)].map(part => part.segment);
  return Array.from(value);
}

// 导出给单测：最多 2 行、每行 12 个字符，超出部分截断。
export function textLines(text, maxLength = TEXT_MAX_LENGTH, lineLength = TEXT_LINE_LENGTH, maxLines = TEXT_MAX_LINES) {
  const chars = graphemes(text).slice(0, maxLength);
  const lines = [];
  for (let index = 0; index < chars.length && lines.length < maxLines; index += lineLength) {
    lines.push(chars.slice(index, index + lineLength).join(''));
  }
  return lines;
}

function textTexture(text, { background = '#24302f', color = '#ffffff', width = 512, height = 256 } = {}) {
  if (!text || typeof document === 'undefined') return null;
  const label = graphemes(text).slice(0, TEXT_MAX_LENGTH).join('');
  const key = `${label}|${background}|${color}|${width}x${height}`;
  let texture = textTextures.get(key);
  if (texture) {
    // Map 的插入顺序即 LRU 顺序：命中后移到末尾。
    textTextures.delete(key);
    textTextures.set(key, texture);
  } else {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    context.fillStyle = background;
    context.fillRect(0, 0, width, height);
    context.fillStyle = color;
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.font = '700 64px "PingFang SC", system-ui, sans-serif';
    // 最多两行、每行 12 字，超长直接截断；fillText 不解析 HTML。
    const lines = textLines(text);
    lines.forEach((line, index) => {
      context.fillText(line, width / 2, height / 2 + (index - (lines.length - 1) / 2) * 74, width - 40);
    });
    texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 4;
    textTextures.set(key, texture);
    furnitureShared.textures.add(texture);
    // 超出上限时淘汰最久未使用的贴图；同时从共享集合移除并释放 GPU 资源。
    while (textTextures.size > TEXT_TEXTURE_CACHE_LIMIT) {
      const oldestKey = textTextures.keys().next().value;
      const oldest = textTextures.get(oldestKey);
      textTextures.delete(oldestKey);
      furnitureShared.textures.delete(oldest);
      oldest?.dispose();
    }
  }
  return texture;
}

export function textTextureCacheSize() {
  return textTextures.size;
}

function textPanel(parent, text, x, y, z, width, height, options) {
  const texture = textTexture(text, options);
  if (!texture) return null;
  // 文字材质按贴图生成，不进入共享材质集合；disposeScene 会随场景释放它，
  // 贴图本身由 furnitureShared.textures 跨场景保留。
  const material = new THREE.MeshBasicMaterial({ map: texture, toneMapped: false });
  const panel = solid(parent, unitPlane, material, x, y, z);
  panel.scale.set(width, height, 1);
  panel.castShadow = false;
  return panel;
}

function rotationOf(item) {
  if (Number.isFinite(item.rotation)) return item.rotation;
  return item.facing === -1 ? Math.PI : 0;
}

// ── 各 kind 的构建函数 ─────────────────────────────────────────

function counter(group, item) {
  const width = number(item.width, 1);
  const depth = number(item.depth, .6);
  const height = number(item.height, 1);
  const body = item.color ? standard(item.color) : surfaces.counter;
  box(group, body, 0, height * .44, 0, width, height * .88, depth, true);
  box(group, surfaces.counterTop, 0, height * .88 + .04, 0, width + .08, .07, depth + .08, true);
  box(group, surfaces.frame, 0, .055, 0, width - .12, .11, depth - .1);
  box(group, surfaces.trim, 0, height * .58, depth / 2 + .006, width - .24, .035, .014);
}

function fridge(group, item) {
  const width = number(item.width, .7);
  const depth = number(item.depth, .7);
  const height = number(item.height, 1.78);
  const body = item.color ? standard(item.color) : surfaces.fridge;
  box(group, body, 0, height / 2, 0, width, height, depth, true);
  box(group, surfaces.frame, 0, height * .58, depth / 2 + .005, width - .05, .012, .012);
  box(group, surfaces.chrome, -width / 2 + .1, height * .66, depth / 2 + .03, .03, .44, .03, true);
}

function bench(group, item) {
  const width = number(item.width, 2.2);
  const depth = number(item.depth, .55);
  const height = number(item.height, .5);
  const body = item.color ? standard(item.color) : surfaces.wood;
  // 座面三条木条 + 两端金属脚，坐下高度与 seat.height 对得上。
  const slat = Math.max(.12, depth / 3 - .025);
  for (const [index, offset] of [-1, 0, 1].entries()) {
    box(group, body, 0, height - .045, offset * (slat + .025), width, .09, slat, true);
  }
  for (const side of [-1, 1]) {
    box(group, surfaces.frame, side * (width / 2 - .16), (height - .09) / 2, 0, .07, height - .09, depth - .06, true);
  }
  box(group, surfaces.frame, 0, .03, 0, width - .3, .05, .07, true);
}

function planter(group, item) {
  const width = number(item.width, .64);
  const depth = number(item.depth, .64);
  const height = number(item.height, .62);
  const radius = Math.min(width, depth) / 2;
  const potHeight = Math.min(height * .62, .55);
  cylinder(group, item.color ? standard(item.color) : surfaces.stone, 0, potHeight / 2, 0, radius, potHeight, 16);
  cylinder(group, surfaces.soil, 0, potHeight + .006, 0, radius * .88, .02, 16);
  // 叶片 InstancedMesh：一盆一次 draw call，颜色作为 instanceColor 变化。
  const leaves = new THREE.InstancedMesh(unitSphere, leafMaterial, 9);
  const dummy = new THREE.Object3D();
  const color = new THREE.Color();
  const leafColor = item.color ? new THREE.Color(item.color) : surfaces.leaf.color;
  for (let index = 0; index < 9; index += 1) {
    const angle = index * 2.4;
    const spread = radius * .7;
    dummy.position.set(
      Math.cos(angle) * spread,
      potHeight + .10 + index * .045,
      Math.sin(angle) * spread,
    );
    dummy.scale.set(Math.max(.08, radius * .5), .035, Math.max(.05, radius * .3));
    dummy.rotation.set(.35, -angle, .2 + Math.sin(index * 2.11) * .4);
    dummy.updateMatrix();
    leaves.setMatrixAt(index, dummy.matrix);
    leaves.setColorAt(index, color.copy(leafColor).offsetHSL(0, 0, index % 2 ? .06 : -.02));
  }
  leaves.instanceMatrix.needsUpdate = true;
  if (leaves.instanceColor) leaves.instanceColor.needsUpdate = true;
  leaves.castShadow = true;
  leaves.receiveShadow = true;
  group.add(leaves);
}

function table(group, item) {
  const width = number(item.width, 1.6);
  const depth = number(item.depth, .9);
  const height = number(item.height, .74);
  const body = item.color ? standard(item.color) : surfaces.wood;
  box(group, body, 0, height - .045, 0, width, .09, depth, true);
  const insetX = Math.max(.06, width / 2 - .14);
  const insetZ = Math.max(.06, depth / 2 - .14);
  for (const x of [-1, 1]) {
    for (const z of [-1, 1]) {
      box(group, surfaces.frame, x * insetX, (height - .09) / 2, z * insetZ, .06, height - .09, .06, true);
    }
  }
}

function chair(group, item) {
  const width = number(item.width, .5);
  const depth = number(item.depth, .5);
  const height = number(item.height, .85);
  const body = item.color ? standard(item.color) : surfaces.fabric;
  const seatHeight = Math.min(.48, height * .55);
  box(group, body, 0, seatHeight, 0, width, .09, depth, true);
  const back = box(group, body, 0, seatHeight + height * .32, -depth / 2 + .04, width, height * .52, .07, true);
  back.rotation.x = -.08;
  for (const x of [-1, 1]) {
    for (const z of [-1, 1]) {
      box(group, surfaces.chrome, x * (width / 2 - .05), seatHeight / 2, z * (depth / 2 - .05), .035, seatHeight, .035, true);
    }
  }
}

// 展位 = 背板 + 台面 + 灯带。灯带用 accent 材质，主题切换时同步变色。
function booth(group, item) {
  const width = number(item.width, 2.4);
  const depth = number(item.depth, 1.6);
  const height = number(item.height, 2.2);
  const body = item.color ? standard(item.color) : surfaces.wood;
  // 背板
  box(group, body, 0, height / 2, -depth / 2 + .04, width, height, .08, true);
  // 两侧立柱
  for (const side of [-1, 1]) {
    box(group, surfaces.frame, side * (width / 2 - .04), height / 2, 0, .08, height, depth, true);
  }
  // 台面 + 前挡板
  box(group, surfaces.counterTop, 0, .95, .1, width - .16, .08, depth * .56, true);
  box(group, surfaces.counter, 0, .52, .1, width - .2, .78, depth * .5, true);
  // 顶部 accent 灯带
  box(group, accentMaterial, 0, height - .07, -depth / 2 + .1, width - .12, .08, .1, true).castShadow = false;
  // 台面上的品牌文字（可选）
  if (item.text) {
    textPanel(group, item.text, 0, .96, depth * .56 / 2 + .14, width * .7, .26, {
      background: '#f7f4ec', color: '#24302f',
    });
  }
}

function poster(group, item) {
  const width = number(item.width, .9);
  const height = number(item.height, 1.3);
  const depth = number(item.depth, .06);
  box(group, surfaces.frame, 0, height / 2, 0, width, height, depth, true);
  box(group, item.color ? standard(item.color) : surfaces.paper, 0, height / 2, depth / 2 + .002, width - .1, height - .1, .012);
  if (item.text) {
    textPanel(group, item.text, 0, height / 2, depth / 2 + .01, width - .18, height - .18, {
      background: item.color || '#efe8d8', color: '#24302f',
    });
  }
}

function kiosk(group, item) {
  const width = number(item.width, .8);
  const depth = number(item.depth, .55);
  const height = number(item.height, 1.55);
  const body = item.color ? standard(item.color) : surfaces.dark;
  box(group, body, 0, height * .36, 0, width, height * .72, depth, true);
  box(group, surfaces.frame, 0, height * .74, 0, width * .92, height * .48, .08, true);
  const screenZ = depth / 2 + .012;
  const screen = box(group, accentMaterial, 0, height * .74, screenZ, width * .82, height * .4, .012, true);
  screen.castShadow = false;
  if (item.text) {
    textPanel(group, item.text, 0, height * .74, screenZ + .01, width * .72, height * .3, {
      background: '#24302f', color: '#ffffff',
    });
  }
}

function rug(group, item) {
  const width = number(item.width, 2.4);
  const depth = number(item.depth, 1.6);
  const height = number(item.height, .02);
  box(group, item.color ? standard(item.color, { roughness: .95 }) : surfaces.cushion,
    0, height / 2 + .01, 0, width, height, depth, true).castShadow = false;
}

function desk(group, item) {
  const width = number(item.width, 1.5);
  const depth = number(item.depth, .75);
  const height = number(item.height, .74);
  const body = item.color ? standard(item.color) : surfaces.wood;
  box(group, body, 0, height - .04, 0, width, .08, depth, true);
  for (const side of [-1, 1]) {
    box(group, surfaces.frame, side * (width / 2 - .06), (height - .08) / 2, 0, .055, height - .08, depth - .08, true);
  }
  box(group, surfaces.frame, 0, height * .58, -depth / 2 + .04, width - .18, .32, .04, true);
}

function sofa(group, item) {
  const width = number(item.width, 1.8);
  const depth = number(item.depth, .8);
  const height = number(item.height, .8);
  const body = item.color ? standard(item.color) : surfaces.fabricDark;
  box(group, body, 0, .36, 0, width, .28, depth, true);
  box(group, surfaces.cushion, 0, .53, .04, width - .24, .12, depth - .24, true);
  const back = box(group, body, 0, .68, -depth / 2 + .09, width, height * .62, .14, true);
  back.rotation.x = -.05;
  for (const side of [-1, 1]) {
    box(group, body, side * (width / 2 - .07), .55, 0, .14, .36, depth, true);
  }
}

function stool(group, item) {
  const width = number(item.width, .44);
  const height = number(item.height, .72);
  const radius = width / 2;
  cylinder(group, item.color ? standard(item.color) : surfaces.cushion, 0, height, 0, radius, .1, 18);
  cylinder(group, surfaces.chrome, 0, height / 2, 0, .04, height, 10);
  cylinder(group, surfaces.chrome, 0, .04, 0, radius * .8, .05, 16);
  const ring = solid(group, new THREE.TorusGeometry(radius * .62, .014, 6, 18), surfaces.chrome, 0, height * .42, 0);
  ring.rotation.x = Math.PI / 2;
}

function umbrella(group, item) {
  const width = number(item.width, 2.4);
  const height = number(item.height, 2.9);
  const radius = width / 2;
  cylinder(group, surfaces.chrome, 0, height / 2, 0, .035, height);
  const canopy = solid(group, unitCone, item.color ? standard(item.color) : surfaces.warm, 0, height - .22, 0);
  canopy.scale.set(radius * 2, .34, radius * 2);
  cylinder(group, surfaces.stone, 0, .05, 0, radius * .28, .1);
}

function lamp(group, item) {
  const width = number(item.width, .35);
  const height = number(item.height, 1.5);
  const radius = width / 2;
  cylinder(group, surfaces.frame, 0, .03, 0, radius * .8, .06, 12);
  cylinder(group, surfaces.chrome, 0, height / 2, 0, .03, height, 8);
  const shade = cylinder(group, accentMaterial, 0, height - .1, 0, radius, .28, 12);
  shade.castShadow = false;
}

function screen(group, item) {
  const width = number(item.width, 1.4);
  const height = number(item.height, 1.0);
  const depth = number(item.depth, .06);
  box(group, surfaces.frame, 0, height * .62, 0, width, height, depth, true);
  box(group, item.color ? standard(item.color) : surfaces.dark, 0, height * .62, depth / 2 + .005, width - .08, height - .08, .01);
  for (const side of [-1, 1]) {
    box(group, surfaces.frame, side * (width / 2 - .12), .18, 0, .06, .36, .06, true);
  }
  box(group, surfaces.frame, 0, .02, 0, width * .7, .04, depth * 4, true);
}

function shelf(group, item) {
  const width = number(item.width, .9);
  const depth = number(item.depth, .35);
  const height = number(item.height, 1.4);
  const body = item.color ? standard(item.color) : surfaces.wood;
  box(group, body, 0, height / 2, -depth / 2 + .015, width, height, .03);
  for (const side of [-1, 1]) {
    box(group, surfaces.frame, side * (width / 2 - .015), height / 2, 0, .03, height, depth);
  }
  const shelves = Math.max(2, Math.round(height / .38));
  for (let index = 0; index <= shelves; index += 1) {
    box(group, body, 0, (index / shelves) * height, 0, width - .04, .03, depth - .02);
  }
}

export const FURNITURE_REGISTRY = Object.freeze({
  bench,
  booth,
  chair,
  counter,
  desk,
  fridge,
  kiosk,
  lamp,
  planter,
  poster,
  rug,
  screen,
  shelf,
  sofa,
  stool,
  table,
  umbrella,
});

export const FURNITURE_KINDS = Object.freeze(Object.keys(FURNITURE_REGISTRY).sort());

// 构建一个家具 item。未知 kind 在构建期失败：错误信息包含 zone id 与索引，
// 便于客户配置直接定位到 JSON 位置。
export function buildFurnitureItem(parent, zone, item, index) {
  const build = FURNITURE_REGISTRY[item?.kind];
  const where = `zone ${zone?.id ?? '<unknown>'} furniture[${index}]`;
  if (!build) {
    throw new Error(
      `${where}: 未知家具 kind ${JSON.stringify(item?.kind)}；可用: ${FURNITURE_KINDS.join(', ')}`,
    );
  }
  const group = new THREE.Group();
  group.position.set(number(item.x, 0), 0, number(item.z, 0));
  group.rotation.y = rotationOf(item);
  parent.add(group);
  build(group, item);
  return group;
}

export function buildZoneFurniture(parent, zone) {
  const items = zone?.furniture ?? [];
  for (let index = 0; index < items.length; index += 1) {
    buildFurnitureItem(parent, zone, items[index], index);
  }
}