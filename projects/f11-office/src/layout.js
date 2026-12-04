// 场景布局数据。区域（zone）是唯一的真源：
// 每个区域包含 floor（占地多边形）、walls（会阻挡的墙段）、areas（装饰地面）、
// obstacles（碰撞盒）、seats（座位）和 map/mapFurniture（小地图样式）。
// office.js 仍然消费下面这些具名导出构建主办公区，保持原有几何不变。
// 新增区域时只需要在 zones 里追加数据，并在 zones.js 里提供对应几何构建。

const officeFloor = [[-10, -3.8], [-7.5, -6], [8.6, -6], [10.4, -4.2], [10.4, 4.9], [9.4, 5.9], [-10, 5.9]];
const meeting = [[-9.1, -3.5], [-7.2, -5.2], [-2.1, -5.2], [-2.1, 1.2], [-9.1, 1.2]];
const workArea = [[-.7, -5.2], [8.6, -5.2], [9.4, -4.4], [9.4, -.4], [-.7, -.4]];
const meetingWalls = meeting.flatMap((start, index) => {
  const end = meeting[(index + 1) % meeting.length];
  return index === 3
    ? [[start, [-3.6, 1.2]], [[-5.4, 1.2], end]]
    : [[start, end]];
});

// 入口附近的走廊区域，仅用于状态栏定位，不参与碰撞。
const entryArea = [[6, 1], [10.4, 1], [10.4, 4.9], [9.4, 5.9], [6, 5.9]];

export const destinations = {
  meeting: { point: [-4.5, -.3], label: '悉尼歌剧院会议室' },
  desks: { point: [5.4, -.65], label: '开放工位' },
  entry: { point: [7.9, 3.4], label: '走廊入口' },
  reception: { point: [7.2, 2.55], label: '接待区' },
  pantry: { point: [-2.1, 4.0], label: '茶水间' },
};

export const desks = [1, 3, 5, 7].flatMap(x => [
  { x, z: -4.3, facing: 1 },
  { x, z: -2.05, facing: -1 },
]);
export const conference = { x: -5.6, z: -2.95, width: 3.4, depth: 1.2 };
export const conferenceChairs = [-6.65, -5.6, -4.55].flatMap(x => [
  { x, z: -3.89, facing: 1 },
  { x, z: -2.01, facing: -1 },
]);
export const planters = [[-8.4, .6], [-7.7, 4.65], [-.35, 3.45], [8.9, -4.45], [9.15, 2]];
export const bench = { x: -5.35, z: 4.75, width: 2.6, depth: .57 };
export const deskSeats = desks.map(({ x, z, facing }, index) => ({
  id: 'desk-' + index, x, z: z - facing * .75, facing, label: '工位椅', height: .55,
}));
export const meetingSeats = conferenceChairs.map((chair, index) => ({
  ...chair, id: 'meeting-' + index, label: '会议室座位', height: .55,
}));
export const benchSeat = { id: 'bench', x: bench.x, z: bench.z, facing: -1, label: '走廊长椅', height: .53 };

// B2 程序化家具的碰撞体。尺寸取自 office.js 里对应几何的占地，
// 四棵高绿植按 scale 缩放花盆直径（叶冠在头顶，不额外扩大）。
const decorObstacles = [
  { id: 'coffee', x: 3.9, z: 5.58, width: 1.06, depth: .44, color: '#8a6a4c' },
  { id: 'water', x: -2.7, z: 5.6, width: .46, depth: .44, color: '#cfd6d1' },
  { id: 'bookshelf', x: -1.1, z: 5.62, width: 1.5, depth: .34, color: '#9a8064' },
  { id: 'entry-console', x: 8.9, z: 5.62, width: 1.0, depth: .32, color: '#9a8064' },
  { id: 'side-table', x: -6.95, z: 4.75, width: .62, depth: .62, color: '#b08b63' },
  { id: 'floor-lamp', x: -3.85, z: 5.35, width: .38, depth: .38, color: '#9eaaaa' },
  { id: 'credenza', x: -8.62, z: -2.6, width: .38, depth: 1.5, color: '#9a8064' },
  { id: 'tall-plant-lounge', x: -9.55, z: 4.75, width: .61, depth: .61, color: '#456f47' },
  { id: 'tall-plant-entry', x: 9.72, z: 5.02, width: .64, depth: .64, color: '#456f47' },
  { id: 'tall-plant-south', x: 8.55, z: -5.4, width: .68, depth: .68, color: '#456f47' },
  { id: 'tall-plant-meeting', x: -7.8, z: -3.95, width: .53, depth: .53, color: '#456f47' },
];

// 主办公区碰撞体：保留改版前的顺序，再追加 B2 家具（顺序不影响判定）。
const officeObstacles = [
  { x: bench.x, z: bench.z, width: bench.width, depth: bench.depth },
  { x: conference.x, z: conference.z, width: conference.width, depth: conference.depth },
  ...desks.map(({ x, z }) => ({ x, z, width: 1.72, depth: .76 })),
  ...[...meetingSeats, ...deskSeats].map(({ x, z }) => ({ x, z, width: .55, depth: .55 })),
  ...planters.map(([x, z]) => ({ x, z, width: .64, depth: .64 })),
  ...decorObstacles,
];

const officeSeats = [...deskSeats, ...meetingSeats, benchSeat];

// ── 接待 / 休闲等候区（入口南侧） ─────────────────────────────
// 台体南沿留在 z 1.475，避开座椅座面前沿（z 1.44），避免座面埋进实心台体。
const receptionCounter = { x: 6.9, z: 1.75, width: 2.2, depth: .55 };
const receptionSeats = [
  { id: 'reception-desk', x: 6.9, z: 1.2, facing: 1, label: '接待台座椅', height: .55, style: 'deskChair' },
  { id: 'reception-lounge-0', x: 8.4, z: 2.7, facing: 1, label: '休闲沙发椅', height: .55, style: 'armchair' },
  { id: 'reception-lounge-1', x: 9.8, z: 2.7, facing: 1, label: '休闲沙发椅', height: .55, style: 'armchair' },
];

// 沙发椅的扶手外沿约 .82×.6，碰撞盒不能沿用办公椅的 .55×.55。
const seatFootprint = seat => seat.style === 'armchair'
  ? { x: seat.x, z: seat.z, width: .7, depth: .6 }
  : { x: seat.x, z: seat.z, width: .55, depth: .55 };

const receptionZone = {
  id: 'reception',
  label: '接待 / 休闲等候区',
  build: 'zones',
  floor: [[5.7, .1], [10.15, .1], [10.15, 2.95], [9.55, 3.1], [5.7, 3.1]],
  boundary: 'interior',
  // 低隔断；北侧整面留空，作为从入口进入的门洞。
  walls: [
    [[5.95, .1], [9.4, .1]],
    [[5.7, .55], [5.7, 2.6]],
  ],
  areas: [
    { id: 'reception-rug', polygon: [[8.05, 2.1], [10.1, 2.1], [10.1, 3.02], [8.05, 3.02]], fill: '#d9c5a6' },
  ],
  obstacles: [
    { ...receptionCounter },
    ...receptionSeats.map(seatFootprint),
  ],
  seats: receptionSeats,
  furniture: [{ kind: 'counter', ...receptionCounter, height: 1.0 }],
  labels: [{ text: '接待 / 休闲等候区', x: 6.9, z: 2.55, width: 2.4, color: '#f3e7d2' }],
  destination: destinations.reception,
  map: { fill: '#efe3cf', stroke: '#c9b28d' },
  mapFurniture: [
    { ...receptionCounter, color: '#a87f5f' },
    ...receptionSeats.map(seat => ({ ...seatFootprint(seat), color: '#8d6a4f' })),
  ],
};

// ── 茶水间（会议室与走廊长椅之间） ───────────────────────────
const pantryBar = { x: -2.15, z: 5.1, width: 2.3, depth: .5 };
// 南沿 z 2.8 贴住茶水间南墙（墙心 z 2.7、厚 .2），不再穿墙。
const pantryFridge = { x: -3.0, z: 3.15, width: .7, depth: .7 };
const pantrySeats = [
  { id: 'pantry-stool-0', x: -2.7, z: 4.5, facing: 1, label: '高脚凳', height: .75, style: 'stool' },
  { id: 'pantry-stool-1', x: -1.6, z: 4.5, facing: 1, label: '高脚凳', height: .75, style: 'stool' },
];

const pantryZone = {
  id: 'pantry',
  label: '茶水间',
  build: 'zones',
  floor: [[-3.4, 2.7], [-.9, 2.7], [-.9, 5.45], [-3.4, 5.45]],
  boundary: 'interior',
  // 东侧整面留空，从中央走廊进入。
  walls: [
    [[-3.4, 2.7], [-3.4, 5.15]],
    [[-3.4, 2.7], [-1.2, 2.7]],
  ],
  areas: [],
  obstacles: [
    { ...pantryBar },
    { ...pantryFridge },
    ...pantrySeats.map(({ x, z }) => ({ x, z, width: .55, depth: .55 })),
  ],
  seats: pantrySeats,
  furniture: [
    { kind: 'counter', ...pantryBar, height: 1.04 },
    { kind: 'fridge', ...pantryFridge, height: 1.78 },
  ],
  // 地签移到冰箱东侧，留在冰箱占地（x -3.35..-2.65，z 2.8..3.5）之外。
  labels: [{ text: '茶水间', x: -1.8, z: 3.75, width: 1.6, color: '#eef2e8' }],
  destination: destinations.pantry,
  map: { fill: '#dce6da', stroke: '#9db8a4' },
  mapFurniture: [
    { ...pantryBar, color: '#8f7a5f' },
    { ...pantryFridge, color: '#8a9692' },
    ...pantrySeats.map(({ x, z }) => ({ x, z, width: .55, depth: .55, color: '#6f8580' })),
  ],
};

export const zones = [
  {
    id: 'office',
    label: '走廊',
    // 由 office.js 构建，zones.js 跳过。
    build: 'office',
    floor: officeFloor,
    boundary: 'exterior',
    walls: meetingWalls,
    areas: [
      { id: 'meeting', polygon: meeting, label: destinations.meeting.label, fill: '#a8ccbb' },
      { id: 'workArea', polygon: workArea, label: destinations.desks.label, fill: '#e0cfad' },
      { id: 'entry', polygon: entryArea, label: destinations.entry.label, fill: null },
    ],
    obstacles: officeObstacles,
    seats: officeSeats,
    map: { fill: '#e5e6d8', stroke: '#9eb2a4' },
    mapFurniture: [
      ...desks.map(({ x, z }) => ({ x, z, width: 1.18, depth: .4, color: '#9c785c' })),
      ...decorObstacles.map(({ x, z, width, depth, color }) => ({ x, z, width, depth, color })),
    ],
  },
  receptionZone,
  pantryZone,
];

// 兼容旧接口：office.js 依赖这些具名导出。
export const floor = officeFloor;
export { meeting, workArea, meetingWalls };

const allSeats = zones.flatMap(zone => zone.seats ?? []);
export const seatsById = new Map(allSeats.map(seat => [seat.id, seat]));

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
// 最后回退到区域自身的标签。
export function zoneLabelAt(x, z) {
  const point = [x, z];
  const interior = zones
    .filter(zone => zone.boundary === 'interior' && inside(point, zone.floor))
    .sort((a, b) => polygonArea(a.floor) - polygonArea(b.floor));
  if (interior.length) return interior[0].label;
  for (const zone of zones) {
    for (const area of zone.areas ?? []) {
      if (area.label && inside(point, area.polygon)) return area.label;
    }
  }
  return zones.find(zone => inside(point, zone.floor))?.label ?? '走廊';
}

// 小地图与寻路网格共用的平面包围盒。
export function floorBounds(extra = 0) {
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const zone of zones) {
    for (const [x, z] of zone.floor) {
      minX = Math.min(minX, x); maxX = Math.max(maxX, x);
      minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z);
    }
  }
  return { minX: minX - extra, maxX: maxX + extra, minZ: minZ - extra, maxZ: maxZ + extra };
}