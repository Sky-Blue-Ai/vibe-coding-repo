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

// ── 天台 / 露台（第二场景） ─────────────────────────────
// 与办公室各自独立的坐标空间：切换场景时，碰撞网格、座位、小地图和渲染对象
// 都按场景重新生成，互不影响。数据仍然沿用 zone 契约，由 roof.js 构建几何。
const rooftopFloor = [[-8, -5.5], [8, -5.5], [8, 5.5], [-8, 5.5]];

export const rooftopDestinations = {
  // 出生点放在楼梯间东侧，避免跟随相机退到楼梯间里面；留出完整跟随距离。
  entry: { point: [2.8, 2.7], label: '天台入口' },
  tables: { point: [0, .2], label: '露台餐桌' },
  view: { point: [0, -3.1], label: '城市观景台' },
};

const rooftopTableSize = { width: 1.6, depth: .9 };
const rooftopTables = [{ x: -3.55, z: .2 }, { x: 3.55, z: .2 }];
// 环绕餐桌的四把椅子：north/south 沿 z 轴，west/east 用 axis:'x'。
// facing 指向桌心，seatApproaches 会把接近点放在椅子背后（桌外）。
const rooftopChairs = rooftopTables.flatMap((table, index) => [
  { id: `roof-n-${index}`, x: table.x, z: table.z - 1.2, facing: 1, label: '露台餐椅', height: .48, style: 'patio' },
  { id: `roof-s-${index}`, x: table.x, z: table.z + 1.2, facing: -1, label: '露台餐椅', height: .48, style: 'patio' },
  { id: `roof-w-${index}`, x: table.x - 1.35, z: table.z, facing: 1, axis: 'x', label: '露台餐椅', height: .48, style: 'patio' },
  { id: `roof-e-${index}`, x: table.x + 1.35, z: table.z, facing: -1, axis: 'x', label: '露台餐椅', height: .48, style: 'patio' },
]);
const rooftopBenchBody = { x: 0, z: -4.15, width: 2.6, depth: .6 };
const rooftopBench = {
  id: 'roof-bench', x: rooftopBenchBody.x, z: rooftopBenchBody.z,
  facing: 1, label: '天台长椅', height: .5, style: 'bench',
};
const rooftopPlanters = [[-6.9, -4.5], [6.9, -4.5], [-6.9, 4.5], [6.9, 4.5]];
// 串灯两端立杆：与 roof.js 的几何共用同一份坐标，并各占一个约 .12m 的碰撞盒。
const rooftopPoles = [[-7.05, 3.55], [7.05, 3.55]];
// 南侧楼梯间：视觉上是一间小屋，碰撞盒挡住整块占地。
const rooftopStair = { x: 0, z: 4.95, width: 3.0, depth: 1.0 };

const rooftopSeats = [...rooftopChairs, rooftopBench];
const rooftopObstacles = [
  { ...rooftopStair },
  ...rooftopTables.map(table => ({ ...table, ...rooftopTableSize })),
  ...rooftopChairs.map(({ x, z }) => ({ x, z, width: .55, depth: .55 })),
  { ...rooftopBenchBody },
  ...rooftopPlanters.map(([x, z]) => ({ x, z, width: .9, depth: .9 })),
  ...rooftopPoles.map(([x, z]) => ({ x, z, width: .12, depth: .12 })),
];

const rooftopZone = {
  id: 'rooftop',
  label: '天台 / 露台',
  build: 'roof',
  floor: rooftopFloor,
  boundary: 'exterior',
  // 女儿墙/栏杆与地面边线重合，碰撞由 boundary:exterior + walls 双重保证。
  walls: rooftopFloor.map((start, index) => [start, rooftopFloor[(index + 1) % rooftopFloor.length]]),
  areas: [
    { id: 'roof-deck', polygon: [[-7.2, -4.9], [7.2, -4.9], [7.2, 3.2], [-7.2, 3.2]], fill: '#b9a07c' },
    // 仅用于状态栏定位的三块区域，与小地图上的目的地一致（不参与碰撞/绘制）。
    { id: 'roof-view', polygon: [[-7.5, -4.9], [7.5, -4.9], [7.5, -1.7], [-7.5, -1.7]], fill: null, label: rooftopDestinations.view.label },
    { id: 'roof-tables', polygon: [[-7.5, -1.7], [7.5, -1.7], [7.5, 2.6], [-7.5, 2.6]], fill: null, label: rooftopDestinations.tables.label },
    { id: 'roof-entry', polygon: [[-7.5, 2.6], [7.5, 2.6], [7.5, 4.9], [-7.5, 4.9]], fill: null, label: rooftopDestinations.entry.label },
  ],
  obstacles: rooftopObstacles,
  seats: rooftopSeats,
  map: { fill: '#ded0b6', stroke: '#b29a76' },
  mapFurniture: [
    { ...rooftopStair, color: '#8c7a63' },
    ...rooftopTables.map(table => ({ ...table, ...rooftopTableSize, color: '#a8794f' })),
    ...rooftopChairs.map(({ x, z }) => ({ x, z, width: .55, depth: .55, color: '#7b8b7d' })),
    { ...rooftopBenchBody, color: '#8a6a4c' },
    ...rooftopPlanters.map(([x, z]) => ({ x, z, width: .9, depth: .9, color: '#456f47' })),
    ...rooftopPoles.map(([x, z]) => ({ x, z, width: .12, depth: .12, color: '#6d7a7b' })),
  ],
};

const rooftopZones = [rooftopZone];

// roof.js 构建几何时读取的布局数据（座位/碰撞仍以 rooftopZone 为准）。
export const rooftopLayout = {
  floor: rooftopFloor,
  tables: rooftopTables,
  tableSize: rooftopTableSize,
  chairs: rooftopChairs,
  bench: rooftopBenchBody,
  planters: rooftopPlanters,
  poles: rooftopPoles,
  stair: rooftopStair,
};

// ── 二层办公室（C4 楼层与电梯） ─────────────────────────────
// 与 1F / 天台各自独立的坐标空间，通过电梯互通。数据仍然沿用 zone 契约：
// 主区域负责外墙、电梯厅与共享大厅，会议室 / 休息区 / 茶水间是 interior
// 子区域（只参与分区标签与碰撞墙，不重复检查外墙边距）。几何由 floor2.js 构建。
const floorTwoFloor = [[-9, -5.2], [-8.2, -6], [8.2, -6], [9, -5.2], [9, 5.2], [8.2, 6], [-8.2, 6], [-9, 5.2]];
const floorTwoMeetingFloor = [[-8.7, -.2], [-2.8, -.2], [-2.8, -5.5], [-8.7, -5.5]];
const floorTwoLoungeFloor = [[.2, -.2], [7.6, -.2], [7.6, -5.5], [.2, -5.5]];
const floorTwoKitchenFloor = [[-8.7, .4], [-2.8, .4], [-2.8, 5.4], [-8.7, 5.4]];

export const floorTwoDestinations = {
  // 出生点放在电梯厅南侧，面向大厅；给跟随相机留出完整后退距离。
  entry: { point: [4.8, 3.2], label: '2F 电梯厅' },
  meeting: { point: [-5.8, -1.2], label: '2F 会议室' },
  lounge: { point: [3.9, -1.1], label: '2F 休息区' },
  kitchen: { point: [-6, 3.6], label: '2F 茶水间' },
  concourse: { point: [0, 2.6], label: '2F 共享大厅' },
};

// 电梯箱体与 1F 一样贴北墙；中心点只用于碰撞/摆放，交互距离由实际几何中心算。
const floorTwoElevator = { x: 6.2, z: 5.55, width: 1.7, depth: .55 };
const floorTwoBenchBody = { x: 0, z: -5.2, width: 2.6, depth: .55 };
const floorTwoTable = { x: -5.8, z: -2.8, width: 3.2, depth: 1.1 };
const floorTwoCoffeeTable = { x: 3.9, z: -2.4, width: 1.5, depth: .8 };
const floorTwoCounter = { x: -6, z: 5.15, width: 3, depth: .55 };
const floorTwoFridge = { x: -8.2, z: 4.9, width: .7, depth: .7 };
const floorTwoCredenza = { x: -8.4, z: -2.8, width: .35, depth: 1.6 };
const floorTwoPlanters = [[7.9, 2.2], [7.9, -4.6], [-1.2, 4.9]];

const floorTwoMeetingSeats = [-7, -5.8, -4.6].flatMap((x, index) => [
  { id: `2f-meeting-n-${index}`, x, z: -3.75, facing: 1, label: '会议室座椅', height: .55, style: 'deskChair' },
  { id: `2f-meeting-s-${index}`, x, z: -1.85, facing: -1, label: '会议室座椅', height: .55, style: 'deskChair' },
]);
const floorTwoLoungeSeats = [
  { id: '2f-lounge-n-0', x: 2.9, z: -3.5, facing: 1, label: '休息区沙发椅', height: .55, style: 'armchair' },
  { id: '2f-lounge-n-1', x: 4.9, z: -3.5, facing: 1, label: '休息区沙发椅', height: .55, style: 'armchair' },
  { id: '2f-lounge-s-0', x: 2.9, z: -1.3, facing: -1, label: '休息区沙发椅', height: .55, style: 'armchair' },
  { id: '2f-lounge-s-1', x: 4.9, z: -1.3, facing: -1, label: '休息区沙发椅', height: .55, style: 'armchair' },
];
const floorTwoKitchenSeats = [-7, -6, -5].map((x, index) => ({
  id: `2f-kitchen-${index}`, x, z: 4.3, facing: 1, label: '吧台高脚凳', height: .75, style: 'stool',
}));
const floorTwoBenchSeat = {
  id: '2f-bench', x: floorTwoBenchBody.x, z: floorTwoBenchBody.z,
  facing: -1, label: '观景长椅', height: .5, style: 'bench',
};

const seatFootprint2f = seat => seat.style === 'armchair'
  ? { x: seat.x, z: seat.z, width: .7, depth: .6 }
  : seat.style === 'bench'
    ? { ...floorTwoBenchBody }
    : { x: seat.x, z: seat.z, width: .55, depth: .55 };

const floorTwoMeetingSeatsObstacles = floorTwoMeetingSeats.map(seatFootprint2f);
const floorTwoLoungeSeatsObstacles = floorTwoLoungeSeats.map(seatFootprint2f);
const floorTwoKitchenSeatsObstacles = floorTwoKitchenSeats.map(seatFootprint2f);

const floorTwoMainZone = {
  id: 'office-2f-main',
  label: '2F 共享大厅',
  build: 'floor2',
  floor: floorTwoFloor,
  boundary: 'exterior',
  // 外墙与隔断由 floor2.js 视觉构建；碰撞边界由 boundary:exterior 保证。
  walls: [],
  areas: [
    { id: '2f-entry', polygon: [[3.2, .4], [7.8, .4], [7.8, 5.2], [3.2, 5.2]], fill: null, label: floorTwoDestinations.entry.label },
    { id: '2f-concourse', polygon: [[-.2, .4], [3.2, .4], [3.2, 5.2], [-.2, 5.2]], fill: null, label: floorTwoDestinations.concourse.label },
  ],
  obstacles: [
    { ...floorTwoElevator },
    { ...floorTwoBenchBody },
    ...floorTwoPlanters.map(([x, z]) => ({ x, z, width: .7, depth: .7 })),
  ],
  seats: [floorTwoBenchSeat],
  map: { fill: '#e9e3d5', stroke: '#b3a68f' },
  mapFurniture: [
    { ...floorTwoElevator, color: '#5f6b6d' },
    { ...floorTwoBenchBody, color: '#a8794f' },
    ...floorTwoPlanters.map(([x, z]) => ({ x, z, width: .7, depth: .7, color: '#456f47' })),
  ],
};

const floorTwoMeetingZone = {
  id: 'office-2f-meeting',
  label: floorTwoDestinations.meeting.label,
  build: 'floor2',
  floor: floorTwoMeetingFloor,
  boundary: 'interior',
  // 北侧整面 + 东侧两段玻璃隔断，中间留 1.2m 门洞。
  walls: [
    [[-8.7, -.2], [-2.8, -.2]],
    [[-2.8, -.2], [-2.8, -2.6]],
    [[-2.8, -3.8], [-2.8, -5.5]],
  ],
  areas: [],
  obstacles: [
    { ...floorTwoTable },
    { ...floorTwoCredenza },
    ...floorTwoMeetingSeatsObstacles,
  ],
  seats: floorTwoMeetingSeats,
  map: { fill: '#efe4cd', stroke: '#cdb994' },
  mapFurniture: [
    { ...floorTwoTable, color: '#b5885c' },
    { ...floorTwoCredenza, color: '#8e7a5f' },
    ...floorTwoMeetingSeatsObstacles.map(item => ({ ...item, color: '#8d9c98' })),
  ],
};

const floorTwoLoungeZone = {
  id: 'office-2f-lounge',
  label: floorTwoDestinations.lounge.label,
  build: 'floor2',
  floor: floorTwoLoungeFloor,
  boundary: 'interior',
  walls: [],
  areas: [],
  obstacles: [
    { ...floorTwoCoffeeTable },
    ...floorTwoLoungeSeatsObstacles,
  ],
  seats: floorTwoLoungeSeats,
  map: { fill: '#e8dfcb', stroke: '#c9b795' },
  mapFurniture: [
    { ...floorTwoCoffeeTable, color: '#8e7a5f' },
    ...floorTwoLoungeSeatsObstacles.map(item => ({ ...item, color: '#8f7f6c' })),
  ],
};

const floorTwoKitchenZone = {
  id: 'office-2f-kitchen',
  label: floorTwoDestinations.kitchen.label,
  build: 'floor2',
  floor: floorTwoKitchenFloor,
  boundary: 'interior',
  walls: [],
  areas: [],
  obstacles: [
    { ...floorTwoCounter },
    { ...floorTwoFridge },
    ...floorTwoKitchenSeatsObstacles,
  ],
  seats: floorTwoKitchenSeats,
  map: { fill: '#dfe7dd', stroke: '#aebfab' },
  mapFurniture: [
    { ...floorTwoCounter, color: '#9a8064' },
    { ...floorTwoFridge, color: '#8a9692' },
    ...floorTwoKitchenSeatsObstacles.map(item => ({ ...item, color: '#6f8580' })),
  ],
};

const floorTwoZones = [floorTwoMainZone, floorTwoMeetingZone, floorTwoLoungeZone, floorTwoKitchenZone];

// floor2.js 构建几何时读取的布局数据（座位 / 碰撞仍以 floorTwoZones 为准）。
export const floorTwoLayout = {
  floor: floorTwoFloor,
  meetingFloor: floorTwoMeetingFloor,
  loungeFloor: floorTwoLoungeFloor,
  kitchenFloor: floorTwoKitchenFloor,
  elevator: floorTwoElevator,
  bench: floorTwoBenchBody,
  table: floorTwoTable,
  coffeeTable: floorTwoCoffeeTable,
  counter: floorTwoCounter,
  fridge: floorTwoFridge,
  credenza: floorTwoCredenza,
  planters: floorTwoPlanters,
};

// 电梯：1F 与 2F 各一部，目标场景直接对应另一层。天台不在电梯网络里，
// 仍通过场景按钮进入；客户端点击电梯时复用 C3 的 switch-scene / loadScene。
export const elevators = {
  office: { target: 'office-2f', label: '2F' },
  'office-2f': { target: 'office', label: '1F' },
};

// 场景清单：每个场景有各自的 zones / destinations / 小地图包围盒与出生点。
// office 保持默认导出，server 端与既有测试无需改动。
export const sceneOrder = ['office', 'office-2f', 'rooftop'];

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
export const scenes = {
  office: {
    id: 'office',
    label: '办公室',
    floorLabel: '1F',
    mapTitle: '楼层小地图',
    zones,
    destinations,
    cameraFloor: officeFloor,
    overview: { target: [.2, 0, 0], position: [.2, 27, 18] },
    spawn: destinations.entry.point,
    spawnYaw: -1.95,
  },
  'office-2f': {
    id: 'office-2f',
    label: '办公室 2F',
    floorLabel: '2F',
    mapTitle: '2F 小地图',
    zones: floorTwoZones,
    destinations: floorTwoDestinations,
    cameraFloor: floorTwoFloor,
    overview: { target: [0, 0, 0], position: [0, 26, 17] },
    spawn: floorTwoDestinations.entry.point,
    // 出生在电梯厅西侧，面向南边的大厅（相机退到电梯墙前）。
    spawnYaw: Math.PI,
  },
  rooftop: {
    id: 'rooftop',
    label: '天台',
    floorLabel: '天台',
    mapTitle: '天台小地图',
    zones: rooftopZones,
    destinations: rooftopDestinations,
    cameraFloor: rooftopFloor,
    overview: { target: [0, 0, 0], position: [0, 26, 17] },
    spawn: rooftopDestinations.entry.point,
    // 出生在南侧楼梯间前，面向北边的露台（相机在身后）。
    spawnYaw: Math.PI,
  },
};

// 兼容旧接口：office.js 依赖这些具名导出。
export const floor = officeFloor;
export { meeting, workArea, meetingWalls };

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