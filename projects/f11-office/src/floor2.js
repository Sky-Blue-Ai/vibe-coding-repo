import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { floorTwoLayout, scenes } from './layout.js';
import { interactObjectsFor } from './interact.js';
import { mergeStaticMeshes } from './merge.js';

// 二层办公室的程序化几何体（C4）。布局 / 碰撞 / 座位 / 小地图全部来自
// layout.js 的 floorTwoZones；这里只负责“长什么样”。与 1F 的石材 + 暖木不同，
// 2F 用水磨石地面、鼠尾草绿墙面与深色钢框，形成可辨认的楼层差异。

const material = (color, options) => new THREE.MeshStandardMaterial({ color, roughness: .82, ...options });

// 水磨石：浅米色底 + 少量彩色石粒，一张贴图覆盖约 1.8×1.8 个世界单位。
function terrazzoTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 256;
  const ink = canvas.getContext('2d');
  ink.fillStyle = '#e4dac7';
  ink.fillRect(0, 0, 256, 256);
  let seed = 61493;
  const random = () => ((seed = (1664525 * seed + 1013904223) >>> 0) / 4294967296);
  const palette = ['#b58a6a', '#7f9488', '#a9a08e', '#c9b18a', '#8d8578', '#6f8580'];
  for (let i = 0; i < 520; i++) {
    ink.fillStyle = palette[Math.floor(random() * palette.length)];
    const size = .7 + random() * 2.6;
    ink.beginPath();
    ink.ellipse(random() * 256, random() * 256, size, size * (.55 + random() * .7), random() * Math.PI, 0, Math.PI * 2);
    ink.fill();
  }
  ink.globalAlpha = .18;
  ink.fillStyle = '#fff6e4';
  for (let i = 0; i < 900; i++) ink.fillRect(random() * 256, random() * 256, 1.2, 1.2);
  ink.globalAlpha = 1;
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(.56, .56);
  map.anisotropy = 8;
  return map;
}

const floorMap = terrazzoTexture();

const surfaces = {
  floorBase: material('#9c9183', { roughness: .9 }),
  floor: new THREE.MeshPhysicalMaterial({
    color: '#ffffff', roughness: .5, clearcoat: .22, clearcoatRoughness: .38,
    map: floorMap, envMapIntensity: .62,
  }),
  plaster: material('#d7cec0', { roughness: .8 }),
  wallWarm: material('#c7b6a0', { roughness: .82 }),
  concrete: material('#a2988a', { roughness: .86 }),
  frame: material('#38474a', { metalness: .64, roughness: .4 }),
  steel: material('#8c9598', { metalness: .72, roughness: .34 }),
  wood: material('#c09163', { roughness: .58 }),
  woodDark: material('#8f6b45', { roughness: .66 }),
  fabric: material('#7f9187', { roughness: .94 }),
  fabricLight: material('#b8c3b5', { roughness: .94 }),
  cushion: material('#d9c6a6', { roughness: .95 }),
  stone: material('#c8c0b2', { roughness: .7 }),
  metal: material('#4c575a', { metalness: .6, roughness: .4 }),
  chrome: material('#9eaaaa', { metalness: .8, roughness: .27 }),
  glass: new THREE.MeshPhysicalMaterial({
    color: '#c8e2e1', transparent: true, opacity: .17, depthWrite: false, side: THREE.DoubleSide,
    metalness: .08, roughness: .08, clearcoat: .9, clearcoatRoughness: .06,
  }),
  leaf: material('#5c7e50', { roughness: .7 }),
  leafLight: material('#8ea260', { roughness: .68 }),
  soil: material('#3a2f26', { roughness: 1 }),
  pot: material('#8a6a55', { roughness: .85 }),
  white: material('#ece7db', { roughness: .5 }),
  bulb: new THREE.MeshBasicMaterial({ color: '#ffe9c2', toneMapped: false }),
};

const boxGeometry = new THREE.BoxGeometry();
const roundedGeometry = new RoundedBoxGeometry(1, 1, 1, 2, .07);
const chairBaseGeometry = new THREE.CylinderGeometry(.27, .27, .045, 16);
const chairPostGeometry = new THREE.CylinderGeometry(.04, .055, .42, 10);
const stoolSeatGeometry = new THREE.CylinderGeometry(.22, .22, .09, 18);
const stoolPostGeometry = new THREE.CylinderGeometry(.035, .035, .66, 10);
const stoolBaseGeometry = new THREE.CylinderGeometry(.19, .21, .04, 16);
const footrestGeometry = new THREE.TorusGeometry(.16, .014, 6, 18);
const mugGeometry = new THREE.CylinderGeometry(.045, .038, .09, 12);
const potGeometry = new THREE.CylinderGeometry(.24, .18, .4, 12);
const soilGeometry = new THREE.CylinderGeometry(.205, .205, .025, 16);
const leafGeometry = new THREE.SphereGeometry(1, 7, 5);

// 模块级材质 / 几何体 / 纹理跨切换复用；disposeScene 会跳过这些对象。
export const floor2Shared = {
  materials: new Set(Object.values(surfaces)),
  geometries: new Set([
    boxGeometry, roundedGeometry, chairBaseGeometry, chairPostGeometry,
    stoolSeatGeometry, stoolPostGeometry, stoolBaseGeometry, footrestGeometry,
    mugGeometry, potGeometry, soilGeometry, leafGeometry,
  ]),
  textures: new Set([floorMap]),
};

const labelTextures = new Map();
function labelTexture({ text, color }) {
  const key = `${text}|${color}`;
  let texture = labelTextures.get(key);
  if (!texture) {
    const canvas = document.createElement('canvas');
    canvas.width = 768;
    canvas.height = 128;
    const ink = canvas.getContext('2d');
    ink.fillStyle = color;
    ink.textAlign = 'center';
    ink.textBaseline = 'middle';
    ink.font = 'bold 64px "PingFang SC", system-ui, sans-serif';
    ink.fillText(text, 384, 70, 730);
    texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    labelTextures.set(key, texture);
    floor2Shared.textures.add(texture);
  }
  return texture;
}

function solid(parent, geometry, surface, x, y, z) {
  const mesh = new THREE.Mesh(geometry, surface);
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

function box(parent, surface, x, y, z, width, height, depth, rounded = false) {
  const mesh = solid(parent, rounded ? roundedGeometry : boxGeometry, surface, x, y, z);
  mesh.scale.set(width, height, depth);
  return mesh;
}

function shape(points) {
  const outline = new THREE.Shape();
  points.forEach(([x, z], index) => index ? outline.lineTo(x, -z) : outline.moveTo(x, -z));
  outline.closePath();
  return outline;
}

function floorPatch(parent, points, surface, y = .012) {
  const mesh = new THREE.Mesh(new THREE.ShapeGeometry(shape(points)), surface);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.set(0, y, 0);
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

function slab(parent, points, surface, y, depth) {
  const mesh = solid(parent, new THREE.ExtrudeGeometry(shape(points), { depth, bevelEnabled: false }), surface, 0, y, 0);
  mesh.rotation.x = -Math.PI / 2;
  mesh.castShadow = true;
  return mesh;
}

// ── 围护结构 ─────────────────────────────────────────────
function perimeterWall(parent, [[ax, az], [bx, bz]], { glass = false } = {}) {
  const dx = bx - ax, dz = bz - az, length = Math.hypot(dx, dz);
  const wall = new THREE.Group();
  wall.position.set((ax + bx) / 2, 0, (az + bz) / 2);
  wall.rotation.y = -Math.atan2(dz, dx);
  parent.add(wall);

  box(wall, surfaces.concrete, 0, .3, 0, length + .1, .6, .2);
  box(wall, surfaces.frame, 0, .065, 0, length + .1, .13, .24);
  box(wall, surfaces.frame, 0, 3.06, 0, length + .12, .1, .22);
  if (glass) {
    box(wall, surfaces.plaster, 0, .68, 0, length + .1, .12, .2);
    const pane = box(wall, surfaces.glass, 0, 1.82, 0, length, 2.2, .028);
    pane.castShadow = false;
    const bays = Math.ceil(length / 1.7);
    for (let i = 0; i <= bays; i++) {
      box(wall, surfaces.frame, (i / bays - .5) * length, 1.82, 0, .07, 2.24, .17);
    }
    box(wall, surfaces.frame, 0, .74, 0, length + .04, .045, .2);
  } else {
    box(wall, surfaces.plaster, 0, 1.82, 0, length + .1, 2.32, .2);
    box(wall, surfaces.wallWarm, 0, .75, .104, length, 1.02, .018);
    box(wall, surfaces.frame, 0, 1.28, .112, length, .035, .028);
  }
}

function glassPartition(parent, [[ax, az], [bx, bz]]) {
  const dx = bx - ax, dz = bz - az, length = Math.hypot(dx, dz);
  const wall = new THREE.Group();
  wall.position.set((ax + bx) / 2, 0, (az + bz) / 2);
  wall.rotation.y = -Math.atan2(dz, dx);
  parent.add(wall);
  box(wall, surfaces.wood, 0, .22, 0, length + .06, .44, .14);
  box(wall, surfaces.frame, 0, .46, 0, length + .08, .06, .16);
  const pane = box(wall, surfaces.glass, 0, 1.68, 0, length, 2.38, .022);
  pane.castShadow = false;
  box(wall, surfaces.frame, 0, 2.9, 0, length + .08, .08, .15);
  const bays = Math.ceil(length / 1.35);
  for (let i = 0; i <= bays; i++) {
    box(wall, surfaces.frame, (i / bays - .5) * length, 1.68, 0, .055, 2.42, .12);
  }
}

// ── 家具 ─────────────────────────────────────────────────
function deskChair(group) {
  solid(group, chairBaseGeometry, surfaces.chrome, 0, .055, 0);
  solid(group, chairPostGeometry, surfaces.chrome, 0, .28, 0);
  box(group, surfaces.fabric, 0, .47, 0, .5, .12, .48, true);
  const back = box(group, surfaces.fabric, 0, .72, -.21, .5, .42, .09, true);
  back.rotation.x = -.1;
}

function armchair(group) {
  box(group, surfaces.fabric, 0, .4, .02, .66, .16, .6, true);
  box(group, surfaces.cushion, 0, .49, .04, .58, .1, .5, true);
  const back = box(group, surfaces.fabric, 0, .72, -.25, .66, .52, .13, true);
  back.rotation.x = -.08;
  for (const side of [-1, 1]) {
    box(group, surfaces.fabric, side * .36, .56, .02, .1, .3, .6, true);
    box(group, surfaces.chrome, side * .26, .19, .22, .05, .3, .05, true);
    box(group, surfaces.chrome, side * .26, .19, -.2, .05, .3, .05, true);
  }
}

function stool(group) {
  solid(group, stoolBaseGeometry, surfaces.chrome, 0, .04, 0);
  solid(group, stoolPostGeometry, surfaces.chrome, 0, .38, 0);
  solid(group, stoolSeatGeometry, surfaces.cushion, 0, .72, 0);
  const ring = solid(group, footrestGeometry, surfaces.chrome, 0, .3, 0);
  ring.rotation.x = Math.PI / 2;
}

function bench(group, width) {
  for (const side of [-1, 1]) {
    box(group, surfaces.metal, side * (width / 2 - .12), .21, 0, .07, .42, .5, true);
    box(group, surfaces.metal, side * (width / 2 - .12), .62, -.2, .07, .46, .07, true);
  }
  for (let i = -2; i <= 2; i++) {
    box(group, surfaces.wood, i * (width / 2.3), .43, 0, .36, .06, .56, true);
    box(group, surfaces.wood, i * (width / 2.3), .66, -.22, .36, .07, .07, true);
  }
}

function meetingTable(parent, { x, z, width, depth }) {
  box(parent, surfaces.wood, x, .82, z, width, .1, depth, true);
  box(parent, surfaces.frame, x, .74, z, width - .3, .05, .09);
  for (const sideX of [-1, 1]) {
    for (const sideZ of [-1, 1]) {
      box(parent, surfaces.frame, x + sideX * (width / 2 - .18), .4, z + sideZ * (depth / 2 - .12), .06, .8, .06, true);
    }
  }
  box(parent, surfaces.white, x - .7, .885, z + .12, .42, .025, .28, true);
  solid(parent, mugGeometry, surfaces.white, x + .6, .92, z - .1);
}

function coffeeTable(parent, { x, z, width, depth }) {
  box(parent, surfaces.woodDark, x, .4, z, width, .07, depth, true);
  for (const sideX of [-1, 1]) {
    for (const sideZ of [-1, 1]) {
      box(parent, surfaces.metal, x + sideX * (width / 2 - .12), .18, z + sideZ * (depth / 2 - .1), .05, .36, .05);
    }
  }
  box(parent, surfaces.white, x + .25, .455, z - .05, .34, .02, .22, true).rotation.y = .08;
}

function counter(parent, { x, z, width, depth, height = 1.04 }) {
  box(parent, surfaces.wood, x, height * .44, z, width, height * .88, depth, true);
  box(parent, surfaces.stone, x, height * .88 + .04, z, width + .08, .07, depth + .08, true);
  box(parent, surfaces.frame, x, .055, z, width - .12, .11, depth - .1);
  box(parent, surfaces.steel, x + .8, height + .02, z, .34, .03, .26, true);
  const faucet = solid(parent, new THREE.CylinderGeometry(.018, .022, .26, 8), surfaces.chrome, x + .8, height + .16, z - .08);
  faucet.rotation.z = .18;
  // 吊柜。
  box(parent, surfaces.wood, x, 2.35, z - .1, width - .2, .62, .34, true);
  box(parent, surfaces.frame, x, 2.03, z - .1, width - .16, .04, .36);
  for (let i = 0; i < 3; i++) solid(parent, mugGeometry, surfaces.white, x - .6 + i * .3, height + .09, z + .28);
}

function fridge(parent, { x, z, width, depth, height = 1.76 }) {
  box(parent, surfaces.steel, x, height / 2, z, width, height, depth, true);
  box(parent, surfaces.frame, x, height * .58, z + depth / 2 + .006, width - .05, .012, .012);
  box(parent, surfaces.chrome, x - width / 2 + .1, height * .66, z + depth / 2 + .03, .03, .42, .03, true);
}

function credenza(parent, { x, z, width, depth }) {
  box(parent, surfaces.wood, x, .72, z, width, .06, depth, true);
  for (const side of [-.6, .6]) box(parent, surfaces.frame, x, .36, z + side, width - .06, .68, .05, true);
  box(parent, surfaces.white, x + .1, .76, z - .2, .24, .015, .36, true);
  solid(parent, mugGeometry, surfaces.white, x, .79, z + .3);
}

function planter(parent, [x, z]) {
  solid(parent, potGeometry, surfaces.pot, x, .2, z);
  solid(parent, soilGeometry, surfaces.soil, x, .402, z);
  const leaves = new THREE.InstancedMesh(leafGeometry, surfaces.leaf, 18);
  const dummy = new THREE.Object3D();
  const color = new THREE.Color();
  let seed = 3121 + Math.round((x + z) * 37);
  const random = () => ((seed = (1664525 * seed + 1013904223) >>> 0) / 4294967296);
  for (let i = 0; i < 18; i++) {
    const angle = random() * Math.PI * 2;
    const radius = random() * .26;
    dummy.position.set(x + Math.cos(angle) * radius, .62 + random() * .38, z + Math.sin(angle) * radius);
    dummy.scale.set(.12 + random() * .07, .09 + random() * .05, .09 + random() * .05);
    dummy.rotation.set(random() * Math.PI, random() * Math.PI, random() * Math.PI);
    dummy.updateMatrix();
    leaves.setMatrixAt(i, dummy.matrix);
    leaves.setColorAt(i, color.set(i % 3 ? '#5c7e50' : '#8ea260'));
  }
  leaves.instanceMatrix.needsUpdate = true;
  if (leaves.instanceColor) leaves.instanceColor.needsUpdate = true;
  leaves.castShadow = true;
  leaves.receiveShadow = true;
  parent.add(leaves);
}

function floorLabel(parent, { text, x, z, width, color }) {
  const label = new THREE.Mesh(new THREE.PlaneGeometry(width, width / 6),
    new THREE.MeshBasicMaterial({ map: labelTexture({ text, color }), transparent: true, depthWrite: false }));
  label.position.set(x, .03, z);
  label.rotation.x = -Math.PI / 2;
  parent.add(label);
}

// ── 电梯与灯开关 ────────────────────────────────────────
// 箱体朝南（房间侧在本地 -z），楼层指示牌与呼叫按钮朝向玩家。
function elevator(parent, { x, z, floorLabel: current }) {
  const group = new THREE.Group();
  group.position.set(x, 0, z);
  parent.add(group);
  box(group, surfaces.frame, 0, 1.34, 0, 1.86, 2.68, .18);
  box(group, surfaces.steel, 0, 1.2, -.1, 1.62, 2.36, .05);
  box(group, surfaces.frame, 0, 1.2, -.13, .028, 2.32, .02);
  box(group, surfaces.frame, 0, .09, -.1, 1.62, .05, .06);

  const panel = new THREE.Group();
  panel.position.set(.7, 2.3, -.12);
  group.add(panel);
  box(panel, surfaces.frame, 0, 0, 0, .34, .19, .04, true);
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(.27, .12),
    new THREE.MeshBasicMaterial({ map: labelTexture({ text: current, color: '#ffdf9e' }), transparent: true, toneMapped: false }));
  sign.position.z = -.026;
  sign.rotation.y = Math.PI;
  panel.add(sign);

  const button = solid(group, new THREE.CylinderGeometry(.045, .045, .025, 16), surfaces.bulb, .95, 1.05, -.12);
  button.rotation.x = Math.PI / 2;
  button.castShadow = false;
  box(group, surfaces.frame, .95, 1.05, -.125, .09, .11, .014, true);
  return { group };
}

function wallSwitch(parent, { x, z }) {
  const group = new THREE.Group();
  group.position.set(x, 1.3, z);
  parent.add(group);
  box(group, surfaces.white, 0, 0, 0, .03, .22, .15, true);
  const rocker = box(group, surfaces.chrome, .028, 0, 0, .018, .1, .07, true);
  rocker.rotation.z = -.16;
  return { group, setOn(on) { rocker.rotation.z = on ? -.16 : .16; } };
}

// ── 远景城市 ────────────────────────────────────────────
// 只做南 / 东侧近景楼群，透过整面玻璃提供楼层高度感；结构照搬 C1/C2 的
// InstancedMesh 做法，lighting.setCity 用同一套 window/body 材质。
function buildSkyline(parent) {
  let seed = 20877;
  const random = () => ((seed = (1664525 * seed + 1013904223) >>> 0) / 4294967296);
  const specs = [];
  for (let i = 0; i < 14; i++) {
    specs.push({
      x: -18 + i * 2.7 + (random() - .5) * 1.4,
      z: -15 - random() * 9,
      width: 2 + random() * 2.2,
      depth: 2 + random() * 1.8,
      top: -.5 + random() * 5,
    });
  }
  for (let i = 0; i < 8; i++) {
    specs.push({
      x: 13 + random() * 7,
      z: -11 + i * 3.2 + (random() - .5) * 1.4,
      width: 2 + random() * 1.8,
      depth: 2 + random() * 1.8,
      top: -.6 + random() * 4.4,
    });
  }

  const dummy = new THREE.Object3D();
  const shade = new THREE.Color();
  const bodyMaterial = new THREE.MeshStandardMaterial({ color: '#2c3c4a', roughness: .92, metalness: .06 });
  const bodies = new THREE.InstancedMesh(boxGeometry, bodyMaterial, specs.length);
  const windows = [];
  const palette = [new THREE.Color('#ffd39a'), new THREE.Color('#ffc078'), new THREE.Color('#a9cdf0'), new THREE.Color('#d8e8ff')];

  specs.forEach((spec, index) => {
    dummy.position.set(spec.x, (spec.top - 9) / 2, spec.z);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(spec.width, spec.top + 9, spec.depth);
    dummy.updateMatrix();
    bodies.setMatrixAt(index, dummy.matrix);
    bodies.setColorAt(index, shade.setRGB(.9 - random() * .12, .94 - random() * .12, 1 - random() * .12));

    const rows = Math.floor((spec.top + 7) / .6);
    const columns = Math.floor(spec.width / .48) - 1;
    for (let row = 1; row < rows; row++) {
      for (let column = 0; column < columns; column++) {
        if (random() > .55) continue;
        windows.push({
          x: spec.x + (column - (columns - 1) / 2) * .48,
          y: -7 + row * .6,
          z: spec.z + spec.depth / 2 + .03,
          color: palette[Math.floor(random() * palette.length)],
        });
      }
    }
  });
  bodies.instanceMatrix.needsUpdate = true;
  if (bodies.instanceColor) bodies.instanceColor.needsUpdate = true;
  parent.add(bodies);

  const windowMaterial = new THREE.MeshBasicMaterial({ color: '#ffffff', toneMapped: false, fog: true });
  const windowMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, .035), windowMaterial, Math.max(1, windows.length));
  windows.forEach((spec, index) => {
    dummy.position.set(spec.x, spec.y, spec.z);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(.24, .13, .035);
    dummy.updateMatrix();
    windowMesh.setMatrixAt(index, dummy.matrix);
    windowMesh.setColorAt(index, spec.color);
  });
  windowMesh.instanceMatrix.needsUpdate = true;
  if (windowMesh.instanceColor) windowMesh.instanceColor.needsUpdate = true;
  parent.add(windowMesh);

  return { bodies, windows: windowMesh, windowMaterial, bodyMaterial };
}

function buildSeat(scene, seat) {
  const group = new THREE.Group();
  group.position.set(seat.x, 0, seat.z);
  if (seat.facing === -1) group.rotation.y = Math.PI;
  scene.add(group);
  if (seat.style === 'armchair') armchair(group);
  else if (seat.style === 'stool') stool(group);
  else if (seat.style === 'bench') bench(group, 2.6);
  else deskChair(group);
  mergeStaticMeshes(group, { keepGeometries: floor2Shared.geometries });
  group.traverse(object => {
    if (object.isMesh) object.userData.seats = [seat];
  });
  return group;
}

export function buildFloor2(scene) {
  const layout = floorTwoLayout;
  const building = new THREE.Group();
  building.name = 'floor2-building';
  scene.add(building);
  const decor = new THREE.Group();
  decor.name = 'floor2-decor';
  scene.add(decor);

  // 地板 + 天花板。
  slab(decor, layout.floor, surfaces.floorBase, -.2, .2);
  floorPatch(decor, layout.floor, surfaces.floor, .01);

  const ceiling = material('#ded6c8');
  const ceilingLight = new THREE.MeshBasicMaterial({ color: '#fff0d4', toneMapped: false });
  slab(building, layout.floor, ceiling, 3.2, .16);
  for (const z of [-4.2, -1.3, 1.6, 4.5]) {
    box(building, surfaces.frame, 0, 3.17, z, 13.4, .06, .24);
    box(building, ceilingLight, 0, 3.13, z, 13.2, .025, .16);
  }
  for (const [x, z] of [[-1.5, 2.9], [5.2, 2.9], [-5.8, -2.4], [3.9, -2.4]]) {
    box(building, surfaces.frame, x, 3.17, z, .9, .06, .28);
    box(building, ceilingLight, x, 3.13, z, .8, .025, .18);
  }

  const edges = layout.floor.map((start, index) => [start, layout.floor[(index + 1) % layout.floor.length]]);
  for (const edge of edges) {
    const glass = edge.every(([, z]) => z <= -5.19) || edge.every(([x]) => x >= 8.19);
    perimeterWall(building, edge, { glass });
  }

  // 会议室玻璃隔断。
  for (const wall of scenes['office-2f'].zones.find(zone => zone.id === 'office-2f-meeting').walls) {
    glassPartition(building, wall);
  }

  // 家具。
  meetingTable(decor, layout.table);
  coffeeTable(decor, layout.coffeeTable);
  counter(decor, layout.counter);
  fridge(decor, layout.fridge);
  credenza(decor, layout.credenza);
  for (const point of layout.planters) planter(decor, point);

  floorLabel(decor, { text: '2F 共享大厅', x: 0, z: 3.4, width: 3.2, color: '#f4ead6' });
  floorLabel(decor, { text: '会议室', x: -5.8, z: -1.4, width: 2, color: '#f4ead6' });
  floorLabel(decor, { text: '休息区', x: 3.9, z: -4.5, width: 1.8, color: '#f4ead6' });
  floorLabel(decor, { text: '茶水间', x: -6, z: 4.0, width: 1.8, color: '#f2f4ea' });

  const seatingTargets = scenes['office-2f'].zones.flatMap(zone => zone.seats ?? []).map(seat => buildSeat(scene, seat));

  // 电梯与灯开关是独立的射线目标，不并入 decor，避免隔着墙被遮挡判定误伤。
  const interactables = [];
  function interactive(feature, id) {
    feature.group.traverse(object => { object.userData.interact = id; });
    interactables.push(feature.group);
    return feature;
  }
  const elevatorFeature = interactive(elevator(scene, { ...layout.elevator, floorLabel: '2F' }), 'elevator');
  // 灯开关位置只从 config/scenes/office-2f.json 读取，不在 builder 里复制坐标。
  const lightCenter = interactObjectsFor('office-2f').lights?.center;
  if (!lightCenter) throw new Error('office-2f 场景缺少互动物件 lights 的配置');
  const lightSwitch = interactive(
    wallSwitch(scene, { x: lightCenter[0], z: lightCenter[1] }), 'lights',
  );

  // 二层自己的暖光；随灯开关一起明暗。挂在 building 下，切换场景随 world 释放。
  const lamps = [];
  for (const [x, z] of [[-1.5, 2.9], [5.2, 2.9], [-5.8, -2.4], [3.9, -2.4]]) {
    const lamp = new THREE.PointLight('#ffd0a0', 10, 8, 2);
    lamp.position.set(x, 2.55, z);
    lamp.userData.base = 10;
    building.add(lamp);
    lamps.push(lamp);
  }

  const city = buildSkyline(building);
  building.userData.city = city;
  building.userData.interiorGlow = {
    material: ceilingLight,
    on: new THREE.Color('#fff0d4'),
    off: new THREE.Color('#4a4f4a'),
  };
  // 室内是低顶棚，不要在外墙上方投出屋顶阴影。
  building.traverse(object => { object.castShadow = false; });
  mergeStaticMeshes(building, { keepGeometries: floor2Shared.geometries });
  mergeStaticMeshes(decor, { keepGeometries: floor2Shared.geometries });

  const features = {
    elevator: elevatorFeature,
    setLights(on) {
      lightSwitch.setOn(on);
      for (const lamp of lamps) lamp.intensity = on ? lamp.userData.base : lamp.userData.base * .16;
    },
    setLowered() {},
    update() {},
  };

  return {
    seatingTargets,
    building,
    decor,
    city,
    interactables,
    features,
  };
}