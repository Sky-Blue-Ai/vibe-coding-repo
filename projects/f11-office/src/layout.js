// 场景布局数据源已经外置到 config/scenes/*.json（schema v1，见 config/schema.md）。
// 本文件是加载器 / 门面：
//   - 加载并校验 office / office-2f / rooftop / showroom 四份 v1 配置；
//   - 把 v1 的数组字段（destinations / furniture / obstacles）适配成现有运行时
//     形状（destinations 对象、具名几何常量），再把旧具名导出原样暴露给 builder、
//     server 与测试；
//   - 场景坐标不再写在这里；新增纯数据场景只需要加一份 JSON 并登记到 sceneSources。
//
// 互动物件数据在 config/scenes 的 zones[].interactables；src/interact.js 从
// 这里派生 interactObjectsByScene，保留原有纯函数。

import officeConfig from '../config/scenes/office.json' with { type: 'json' };
import office2fConfig from '../config/scenes/office-2f.json' with { type: 'json' };
import rooftopConfig from '../config/scenes/rooftop.json' with { type: 'json' };
import showroomConfig from '../config/scenes/showroom.json' with { type: 'json' };
import packageJson from '../package.json' with { type: 'json' };
import { formatErrors, validateSpace } from './config/validator.js';

// 场景配置登记表：顺序即 sceneOrder，也是「新增场景」的唯一登记点。
// 每份 JSON 是一个完整的 v1 空间配置，当前各含 1 个场景：
// office / office-2f / rooftop / showroom。
const sceneSources = [
  { file: 'config/scenes/office.json', config: officeConfig },
  { file: 'config/scenes/office-2f.json', config: office2fConfig },
  { file: 'config/scenes/rooftop.json', config: rooftopConfig },
  { file: 'config/scenes/showroom.json', config: showroomConfig },
];

function assertValid(config, label) {
  const result = validateSpace(config);
  if (!result.ok) {
    throw new Error(`${label} 场景配置不符合 v1 契约:\n${formatErrors(result.errors)}`);
  }
}

for (const { file, config } of sceneSources) assertValid(config, file);

// 合并成一个空间：space 元数据取第一份（defaultScene 保持 office），
// scenes 按登记顺序拼接。这样跨场景 id 唯一性 / defaultScene 引用也会被校验。
const spaceMeta = sceneSources[0].config.space;
const configScenes = sceneSources.flatMap(({ config }) => config.scenes);
export const spaceConfig = {
  schemaVersion: sceneSources[0].config.schemaVersion,
  space: spaceMeta,
  scenes: configScenes,
};
assertValid(spaceConfig, '合并后的空间配置');

// ── 稳定配置哈希 ──────────────────────────────────────────────
// 客户端与服务端都从同一份模块计算，部署版本不同（旧 JS + 新 JSON）时
// 会得到不同 hash。join options 带上它，服务端比对后拒绝不一致的连接。
// 不依赖 crypto / Node：对键排序后做 FNV-1a 64 位，浏览器与 Node 结果一致。
const FNV_OFFSET_BASIS = 0xcbf29ce484222325n;
const FNV_PRIME = 0x100000001b3n;

function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort()
      .map(key => `${JSON.stringify(key)}:${canonicalJson(value[key])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value);
}

function hashText(text) {
  let hash = FNV_OFFSET_BASIS;
  for (let index = 0; index < text.length; index++) {
    hash ^= BigInt(text.charCodeAt(index));
    hash = BigInt.asUintN(64, hash * FNV_PRIME);
  }
  return hash.toString(16).padStart(16, '0');
}

export function configHashOf(config) {
  return hashText(canonicalJson(config));
}

export const configHash = configHashOf(spaceConfig);
export const schemaVersion = spaceConfig.schemaVersion;
// configHash 只覆盖 JSON 数据；builder / 导航 / 互动映射等代码改动不会改变它。
// buildVersion 覆盖代码版本（当前取 package.json version，部署时随发布递增）：
// 两者一起写进 /health 与 join ack，客户端 / 服务端任一不一致都明确报错。
export const buildVersion = packageJson.version;

// ── 配置 → 运行时场景 ────────────────────────────────────────
// v1 的 destinations 是数组；现有代码 / 测试按 id 取对象，这里保持旧形状。
function destinationsOf(scene) {
  return Object.fromEntries(scene.destinations.map(({ id, point, label }) => [id, { point, label }]));
}

function adaptScene(scene) {
  const destinations = destinationsOf(scene);
  // spawn 与 destinations.entry 是同一语义的两份写法：加载时强制一致，
  // 避免客户端出生点和「入口」按钮/小地图指向不同位置。
  if (destinations.entry
    && (scene.spawn[0] !== destinations.entry.point[0]
      || scene.spawn[1] !== destinations.entry.point[1])) {
    throw new Error(
      `${scene.id}: spawn [${scene.spawn}] 必须与 destinations.entry.point `
      + `[${destinations.entry.point}] 一致`,
    );
  }
  return {
    id: scene.id,
    label: scene.label,
    floorLabel: scene.floorLabel,
    mapTitle: scene.mapTitle,
    build: scene.build,
    zones: scene.zones,
    destinations,
    cameraFloor: scene.camera.floor,
    overview: {
      target: scene.camera.overview.target,
      position: scene.camera.overview.position,
    },
    // 旧接口约定 spawn 就是入口目的地那个数组（测试按引用比较），
    // v1 里两者是独立字段，这里恢复同一引用。
    spawn: destinations.entry?.point ?? scene.spawn,
    spawnYaw: scene.spawnYaw,
    tour: scene.tour,
    camera: scene.camera,
  };
}

export const sceneOrder = configScenes.map(scene => scene.id);

export const scenes = Object.fromEntries(
  configScenes.map(scene => [scene.id, adaptScene(scene)]),
);

// 合并成一个空间时 space 元数据只取第一份（defaultScene 保持 office），但
// 每份场景 JSON 仍携带自己的 space.theme。客户端切换场景时按 sceneId 取主题，
// 让「加一份 JSON」同时带来品牌名 / 主色变化；没有单独主题的场景回退到合并空间。
export const sceneThemes = Object.fromEntries(
  sceneSources.flatMap(({ config }) => config.scenes.map(scene => [scene.id, config.space.theme])),
);

// 导览站点：优先用场景声明的 tour.waypoints，label 缺省时按 id / 坐标回退到
// destinations 的展示名。返回值是稳定的运行时形状，避免 UI 直接读原始 JSON。
export function tourWaypointsOf(sceneOrId) {
  const scene = typeof sceneOrId === 'string' ? scenes[sceneOrId] : sceneOrId;
  const raw = scene?.tour?.waypoints ?? [];
  const destinations = Object.entries(scene?.destinations ?? {});
  return raw.map((waypoint, index) => {
    const named = destinations.find(([id]) => id === waypoint.id)?.[1]
      ?? destinations.find(([, destination]) => destination.point[0] === waypoint.point[0]
        && destination.point[1] === waypoint.point[1])?.[1];
    return {
      id: waypoint.id ?? `stop-${index + 1}`,
      point: waypoint.point,
      label: waypoint.label ?? named?.label ?? `第 ${index + 1} 站`,
      yaw: waypoint.yaw,
      dwell: waypoint.dwell,
    };
  });
}

// ── 办公室（1F）具名几何 ─────────────────────────────────────
// office.js 仍按原具名常量构建主办公区；下面的值全部从 office 场景配置派生，
// 推导规则与旧 layout.js 的常量公式一致（工位桌心 = 座位 z + facing × .75）。
const officeScene = scenes.office;
// schema v1 要求每个 zone 显式声明 build（不再有「缺省回退 scene.build」），
// 多 builder 场景里由 build 唯一决定具名几何来自哪一块区域。
const officeZone = officeScene.zones.find(zone => zone.build === 'office');
if (!officeZone) throw new Error('office 场景缺少 build: office 的主区域');

const areaPolygon = (zone, id) => {
  const area = zone.areas.find(item => item.id === id);
  if (!area) throw new Error(`${zone.id} 区域缺少 id=${id} 的 areas 项`);
  return area.polygon;
};

const furnitureOf = (zone, kind) => zone.furniture.filter(item => item.kind === kind);
const furnitureRect = (zone, kind, label = kind) => {
  const item = furnitureOf(zone, kind)[0];
  if (!item) throw new Error(`${zone.id} 区域缺少 kind=${label} 的 furniture 项`);
  return { x: item.x, z: item.z, width: item.width, depth: item.depth };
};
const obstacleRect = (zone, id) => {
  const item = zone.obstacles.find(obstacle => obstacle.id === id);
  if (!item) throw new Error(`${zone.id} 区域缺少 id=${id} 的 obstacle`);
  return { x: item.x, z: item.z, width: item.width, depth: item.depth };
};

export const destinations = officeScene.destinations;
export const floor = officeScene.cameraFloor;
export const meeting = areaPolygon(officeZone, 'meeting');
export const workArea = areaPolygon(officeZone, 'work-area');
export const meetingWalls = officeZone.walls;

export const deskSeats = officeZone.seats.filter(seat => seat.id.startsWith('desk-'));
export const meetingSeats = officeZone.seats.filter(seat => seat.id.startsWith('meeting-'));
export const benchSeat = officeZone.seats.find(seat => seat.id === 'bench');
if (!benchSeat) throw new Error('office 场景缺少 id=bench 的座位');

export const desks = deskSeats.map(seat => ({
  x: seat.x,
  // 旧公式：seat.z = desk.z - facing × .75，这里反推桌心。
  z: seat.z + seat.facing * .75,
  facing: seat.facing,
}));
export const conference = furnitureRect(officeZone, 'table', 'table(会议桌)');
export const planters = furnitureOf(officeZone, 'planter').map(({ x, z }) => [x, z]);
export const bench = furnitureRect(officeZone, 'bench', 'bench(走廊长椅)');

// 兼容旧导出：会议椅的位置在旧代码里也以 conferenceChairs 的名称存在。
export const conferenceChairs = meetingSeats.map(({ x, z, facing }) => ({ x, z, facing }));

// ── 天台具名几何 ─────────────────────────────────────────────
const rooftopScene = scenes.rooftop;
const rooftopZone = rooftopScene.zones.find(zone => zone.build === 'roof');
if (!rooftopZone) throw new Error('rooftop 场景缺少 build: roof 的区域');

export const rooftopDestinations = rooftopScene.destinations;
const rooftopTables = furnitureOf(rooftopZone, 'table');
const rooftopTableSize = rooftopTables[0]
  ? { width: rooftopTables[0].width, depth: rooftopTables[0].depth }
  : undefined;
if (!rooftopTableSize) throw new Error('rooftop 场景缺少 kind=table 的 furniture 项');

export const rooftopLayout = {
  floor: rooftopScene.cameraFloor,
  tables: rooftopTables.map(({ x, z }) => ({ x, z })),
  tableSize: rooftopTableSize,
  chairs: rooftopZone.seats.filter(seat => seat.style === 'patio'),
  bench: furnitureRect(rooftopZone, 'bench', 'bench(天台长椅)'),
  planters: furnitureOf(rooftopZone, 'planter').map(({ x, z }) => [x, z]),
  // 串灯两端立杆：与 roof.js 的几何共用同一份坐标，各占约 .12m 的碰撞盒。
  poles: rooftopZone.obstacles
    .filter(obstacle => obstacle.id === 'pole-w' || obstacle.id === 'pole-e')
    .map(({ x, z }) => [x, z]),
  stair: obstacleRect(rooftopZone, 'stair'),
};

// ── 二层办公室（2F）具名几何 ─────────────────────────────────
const floorTwoScene = scenes['office-2f'];
const floorTwoZone = id => {
  const zone = floorTwoScene.zones.find(item => item.id === id);
  if (!zone) throw new Error(`office-2f 场景缺少 id=${id} 的区域`);
  return zone;
};
const floorTwoMainZone = floorTwoZone('office-2f-main');
const floorTwoMeetingZone = floorTwoZone('office-2f-meeting');
const floorTwoLoungeZone = floorTwoZone('office-2f-lounge');
const floorTwoKitchenZone = floorTwoZone('office-2f-kitchen');

export const floorTwoDestinations = floorTwoScene.destinations;
export const floorTwoLayout = {
  floor: floorTwoScene.cameraFloor,
  meetingFloor: floorTwoMeetingZone.floor,
  loungeFloor: floorTwoLoungeZone.floor,
  kitchenFloor: floorTwoKitchenZone.floor,
  // 电梯箱体与 1F 一样贴北墙；中心点只用于碰撞 / 摆放。
  elevator: obstacleRect(floorTwoMainZone, 'elevator'),
  bench: furnitureRect(floorTwoMainZone, 'bench', 'bench(观景长椅)'),
  table: furnitureRect(floorTwoMeetingZone, 'table', 'table(会议桌)'),
  coffeeTable: furnitureRect(floorTwoLoungeZone, 'table', 'table(茶几)'),
  counter: furnitureRect(floorTwoKitchenZone, 'counter'),
  fridge: furnitureRect(floorTwoKitchenZone, 'fridge'),
  credenza: furnitureRect(floorTwoMeetingZone, 'shelf', 'shelf(边柜)'),
  planters: furnitureOf(floorTwoMainZone, 'planter').map(({ x, z }) => [x, z]),
};

// ── 场景级工具 ───────────────────────────────────────────────
// 电梯网络暂未进入 v1 schema（只有 id / label，没有坐标），保留在代码侧；
// label 从目标场景的 floorLabel 派生，避免重复维护。
export const elevators = {
  office: { target: 'office-2f', label: scenes['office-2f'].floorLabel },
  'office-2f': { target: 'office', label: scenes.office.floorLabel },
};

// 场景白名单：join options / switch-scene / 协议字段都统一用它校验。
export function isSceneId(value) {
  return typeof value === 'string' && sceneOrder.includes(value);
}

// 按 sceneId 过滤玩家条目（Map / 条目数组都可用）。服务端仍然广播全部玩家，
// 客户端与测试共用这一条规则决定「谁在当前场景可见」。
export function scenePlayers(players, sceneId) {
  const target = sceneId ?? 'office';
  const visible = [];
  for (const entry of players) {
    if ((entry[1]?.sceneId ?? 'office') === target) visible.push(entry);
  }
  return visible;
}

export const zones = officeScene.zones;

export function seatsIn(zoneList) {
  return new Map(zoneList.flatMap(zone => zone.seats ?? []).map(seat => [seat.id, seat]));
}

export const seatsById = seatsIn(zones);

// 座位接近点：默认沿 z 轴（facing 为 1 时面向 +z，从背后接近）。
export function seatApproaches(seat) {
  if (seat.axis === 'x') {
    return [0, -.57, .57].map(offset => [seat.x - seat.facing * .63, seat.z + offset]);
  }
  return [0, -.57, .57].map(offset => [seat.x + offset, seat.z - seat.facing * .63]);
}

export function inside([x, z], polygon) {
  let enclosed = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [ax, az] = polygon[i], [bx, bz] = polygon[j];
    if ((az > z) !== (bz > z) && x < ax + (bx - ax) * (z - az) / (bz - az)) enclosed = !enclosed;
  }
  return enclosed;
}

export function polygonArea(polygon) {
  let area = 0;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    area += polygon[j][0] * polygon[i][1] - polygon[i][0] * polygon[j][1];
  }
  return Math.abs(area) / 2;
}

// 状态栏定位：优先匹配更小的内部区域（接待区/茶水间），再匹配装饰区域，
// 最后回退到区域自身的标签。传入场景自己的 zone 列表即可支持多场景。
export function zoneLabelAtFor(zoneList, x, z, fallback = zoneList[0]?.label ?? '走廊') {
  const point = [x, z];
  const interior = zoneList
    .filter(zone => zone.boundary === 'interior' && inside(point, zone.floor))
    .sort((a, b) => polygonArea(a.floor) - polygonArea(b.floor));
  if (interior.length) return interior[0].label;
  for (const zone of zoneList) {
    for (const area of zone.areas ?? []) {
      if (area.label && inside(point, area.polygon)) return area.label;
    }
  }
  return zoneList.find(zone => inside(point, zone.floor))?.label ?? fallback;
}

// 兼容旧接口：办公室状态栏定位。
export function zoneLabelAt(x, z) {
  return zoneLabelAtFor(zones, x, z);
}

// 小地图与寻路网格共用的平面包围盒。
export function boundsOf(zoneList, extra = 0) {
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const zone of zoneList) {
    for (const [x, z] of zone.floor) {
      minX = Math.min(minX, x); maxX = Math.max(maxX, x);
      minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z);
    }
  }
  return { minX: minX - extra, maxX: maxX + extra, minZ: minZ - extra, maxZ: maxZ + extra };
}

export function floorBounds(extra = 0) {
  return boundsOf(zones, extra);
}