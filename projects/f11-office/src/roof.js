import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { rooftopLayout, scenes } from './layout.js';
import { mergeStaticMeshes } from './merge.js';

// 天台 / 露台的程序化几何体。布局（座位、碰撞、小地图）仍来自 layout.js 的
// rooftopZone；这里只负责“长什么样”。静态物件按材质合并，城市用实例化网格。
const material = (color, options) => new THREE.MeshStandardMaterial({ color, roughness: .85, ...options });
const surfaces = {
  deckBase: material('#8d7960', { roughness: .9 }),
  deck: material('#ffffff', { roughness: .82, map: deckTexture() }),
  metal: material('#4c575a', { metalness: .62, roughness: .38 }),
  rail: material('#9aa6a6', { metalness: .7, roughness: .32 }),
  wood: material('#a8794f', { roughness: .68 }),
  woodDark: material('#7f5a3c', { roughness: .72 }),
  fabric: material('#7b8f84', { roughness: .94 }),
  cushion: material('#d8c6a4', { roughness: .95 }),
  parasol: material('#e7d7b8', { roughness: .92, side: THREE.DoubleSide }),
  parasolTrim: material('#c2a986', { roughness: .9 }),
  planter: material('#7a6552', { roughness: .88 }),
  soil: material('#3a2f26', { roughness: 1 }),
  leaf: material('#5b7d4f', { roughness: .72 }),
  leafLight: material('#8fa45e', { roughness: .7 }),
  house: material('#b3a692', { roughness: .78 }),
  houseTrim: material('#9a8064', { roughness: .6 }),
  door: material('#5f6b65', { roughness: .6 }),
  glass: new THREE.MeshPhysicalMaterial({
    color: '#cfe4e6', transparent: true, opacity: .16, depthWrite: false, side: THREE.DoubleSide,
    metalness: .1, roughness: .08, clearcoat: .9, clearcoatRoughness: .08,
  }),
  bulb: new THREE.MeshBasicMaterial({ color: '#ffe2a6', toneMapped: false }),
};

// 木板甲板纹理：一张贴图覆盖 4×4 个世界单位，木板宽约 .5m。
function deckTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 256;
  const ink = canvas.getContext('2d');
  ink.fillStyle = '#a8895f';
  ink.fillRect(0, 0, 256, 256);
  let seed = 7319;
  const random = () => ((seed = (1664525 * seed + 1013904223) >>> 0) / 4294967296);
  for (let plank = 0; plank < 8; plank++) {
    const y = plank * 32;
    ink.fillStyle = `hsl(31 27% ${52 + random() * 8}%)`;
    ink.fillRect(0, y, 256, 30);
    ink.strokeStyle = '#5c452c55';
    ink.lineWidth = 2;
    ink.beginPath();
    ink.moveTo(0, y + 30.5);
    ink.lineTo(256, y + 30.5);
    ink.stroke();
    for (let line = 0; line < 5; line++) {
      ink.strokeStyle = random() < .5 ? '#6d51352e' : '#f4dbb43a';
      ink.lineWidth = .7 + random();
      ink.beginPath();
      const wobble = 2 + random() * 3;
      for (let x = 0; x <= 256; x += 32) {
        ink.lineTo(x, y + 6 + line * 4 + Math.sin(x * .03 + line) * wobble);
      }
      ink.stroke();
    }
    ink.fillStyle = '#3d2c1b66';
    ink.fillRect(0, y, 2, 30);
    ink.fillRect(254, y, 2, 30);
  }
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(.25, .25);
  map.anisotropy = 8;
  return map;
}

const boxGeometry = new THREE.BoxGeometry();
const roundedGeometry = new RoundedBoxGeometry(1, 1, 1, 2, .06);

// 天台的长期资源清单：材质/几何体模块级复用，甲板纹理也只画一次。
// disposeScene 会跳过这些对象，只释放每次 buildRoof 动态创建的城市实例、
// 铭牌纹理与角色名牌等。
export const roofShared = {
  materials: new Set(Object.values(surfaces)),
  geometries: new Set([boxGeometry, roundedGeometry]),
  textures: new Set([surfaces.deck.map].filter(Boolean)),
};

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
  mesh.position.y = y;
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

// ── 家具 ────────────────────────────────────────────────
function patioChair(group) {
  const legGeometry = new THREE.CylinderGeometry(.025, .03, .4, 8);
  for (const x of [-.21, .21]) {
    for (const z of [-.18, .18]) solid(group, legGeometry, surfaces.metal, x, .2, z);
  }
  box(group, surfaces.fabric, 0, .43, 0, .47, .07, .45, true);
  const back = box(group, surfaces.fabric, 0, .65, -.21, .47, .42, .07, true);
  back.rotation.x = -.12;
  for (const side of [-1, 1]) {
    box(group, surfaces.metal, side * .25, .5, 0, .045, .045, .46);
    box(group, surfaces.metal, side * .25, .32, .2, .04, .34, .04);
    box(group, surfaces.metal, side * .25, .32, -.2, .04, .34, .04);
  }
}

function benchSeat(group, width) {
  for (const side of [-1, 1]) {
    box(group, surfaces.metal, side * (width / 2 - .12), .21, 0, .07, .42, .5, true);
    box(group, surfaces.metal, side * (width / 2 - .12), .66, -.22, .07, .5, .07, true);
  }
  for (let slat = -2; slat <= 2; slat++) {
    box(group, surfaces.wood, slat * (width / 2.3), .43, 0, .36, .06, .56, true);
    box(group, surfaces.wood, slat * (width / 2.3), .66, -.24, .36, .07, .07, true);
  }
  box(group, surfaces.metal, 0, .24, 0, width - .22, .05, .08);
}

function diningTable(parent, { x, z }, size) {
  for (let slat = 0; slat < 6; slat++) {
    box(parent, surfaces.wood, x, .775, z - size.depth / 2 + .075 + slat * (size.depth / 6), size.width, .05, size.depth / 6 - .012, true);
  }
  box(parent, surfaces.metal, x, .74, z, size.width - .18, .06, .06);
  for (const sideX of [-1, 1]) {
    for (const sideZ of [-1, 1]) {
      box(parent, surfaces.metal, x + sideX * (size.width / 2 - .14), .37, z + sideZ * (size.depth / 2 - .1), .06, .74, .06);
    }
  }
}

function parasol(parent, { x, z }) {
  solid(parent, new THREE.CylinderGeometry(.24, .28, .06, 18), surfaces.metal, x, .03, z);
  solid(parent, new THREE.CylinderGeometry(.035, .045, 2.35, 10), surfaces.metal, x, 1.22, z);
  const canopy = new THREE.Mesh(new THREE.ConeGeometry(1.82, .52, 8, 1, true), surfaces.parasol);
  canopy.position.set(x, 2.55, z);
  canopy.rotation.y = Math.PI / 8;
  canopy.castShadow = true;
  parent.add(canopy);
  const trim = new THREE.Mesh(new THREE.TorusGeometry(1.79, .022, 6, 32), surfaces.parasolTrim);
  trim.position.set(x, 2.3, z);
  trim.rotation.x = Math.PI / 2;
  parent.add(trim);
  solid(parent, new THREE.SphereGeometry(.07, 10, 8), surfaces.parasolTrim, x, 2.85, z);
}

function planter(parent, [x, z]) {
  box(parent, surfaces.planter, x, .28, z, .9, .56, .9, true);
  box(parent, surfaces.soil, x, .555, z, .76, .04, .76);
  // 一丛灌木：同一片叶子用 InstancedMesh，一盆一次 draw call。
  const leafGeometry = new THREE.SphereGeometry(1, 7, 5);
  const leaves = new THREE.InstancedMesh(leafGeometry, surfaces.leaf, 20);
  const dummy = new THREE.Object3D();
  const color = new THREE.Color();
  let seed = 4821 + Math.round((x + z) * 97);
  const random = () => ((seed = (1664525 * seed + 1013904223) >>> 0) / 4294967296);
  for (let i = 0; i < 20; i++) {
    const angle = random() * Math.PI * 2;
    const radius = random() * .28;
    dummy.position.set(x + Math.cos(angle) * radius, .68 + random() * .32, z + Math.sin(angle) * radius);
    dummy.scale.set(.13 + random() * .08, .1 + random() * .06, .1 + random() * .06);
    dummy.rotation.set(random() * Math.PI, random() * Math.PI, random() * Math.PI);
    dummy.updateMatrix();
    leaves.setMatrixAt(i, dummy.matrix);
    leaves.setColorAt(i, color.set(i % 3 ? '#5b7d4f' : '#8fa45e'));
  }
  leaves.instanceMatrix.needsUpdate = true;
  if (leaves.instanceColor) leaves.instanceColor.needsUpdate = true;
  leaves.castShadow = true;
  leaves.receiveShadow = true;
  parent.add(leaves);
}

// ── 女儿墙 / 栏杆 ───────────────────────────────────────
function railing(parent, [[ax, az], [bx, bz]]) {
  const dx = bx - ax, dz = bz - az, length = Math.hypot(dx, dz);
  const wall = new THREE.Group();
  wall.position.set((ax + bx) / 2, 0, (az + bz) / 2);
  wall.rotation.y = -Math.atan2(dz, dx);
  parent.add(wall);
  box(wall, surfaces.rail, 0, 1.12, 0, length + .04, .06, .07, true);
  box(wall, surfaces.rail, 0, .16, 0, length + .04, .05, .06, true);
  const bays = Math.max(1, Math.round(length / 1.7));
  for (let bay = 0; bay <= bays; bay++) {
    box(wall, surfaces.rail, (bay / bays - .5) * length, .65, 0, .05, .96, .05);
  }
  const panel = box(wall, surfaces.glass, 0, .64, 0, length, .82, .012);
  panel.castShadow = false;
}

// ── 楼梯间、串灯 ────────────────────────────────────────
function stairHouse(parent, { x, z, width, depth }) {
  box(parent, surfaces.house, x, 1.15, z, width, 2.3, depth, true);
  box(parent, surfaces.houseTrim, x, 2.32, z, width + .14, .1, depth + .14, true);
  box(parent, surfaces.houseTrim, x, .07, z, width + .1, .14, depth + .1);
  // 面向天台的玻璃门。
  const face = z - depth / 2 - .005;
  box(parent, surfaces.houseTrim, x, 1.05, face - .02, 1.1, 2.1, .06, true);
  const glass = box(parent, surfaces.glass, x, 1.05, face - .05, .92, 1.9, .015);
  glass.castShadow = false;
  box(parent, surfaces.door, x + .46, .98, face - .06, .05, .7, .03);
  solid(parent, new THREE.SphereGeometry(.045, 8, 6), surfaces.rail, x + .38, 1.0, face - .07);
  // 屋顶铭牌。
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const ink = canvas.getContext('2d');
  ink.fillStyle = '#f3e7d2';
  ink.textAlign = 'center';
  ink.textBaseline = 'middle';
  ink.font = 'bold 56px "PingFang SC", system-ui, sans-serif';
  ink.fillText('天台 · ROOFTOP', 256, 68, 480);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(1.7, .425),
    new THREE.MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false }));
  sign.position.set(x, 2.0, face - .07);
  sign.rotation.y = Math.PI;
  parent.add(sign);
}

function stringLights(parent) {
  const poles = rooftopLayout.poles;
  for (const [x, z] of poles) {
    solid(parent, new THREE.CylinderGeometry(.045, .06, 2.9, 10), surfaces.metal, x, 1.45, z);
    solid(parent, new THREE.SphereGeometry(.075, 10, 8), surfaces.rail, x, 2.92, z);
  }
  const start = new THREE.Vector3(poles[0][0], 2.8, poles[0][1]);
  const end = new THREE.Vector3(poles[1][0], 2.8, poles[1][1]);
  const curve = new THREE.QuadraticBezierCurve3(
    start,
    new THREE.Vector3(0, 2.05, 3.55),
    end,
  );
  const wire = new THREE.Mesh(new THREE.TubeGeometry(curve, 32, .012, 4, false), surfaces.metal);
  parent.add(wire);
  const bulbs = new THREE.InstancedMesh(new THREE.SphereGeometry(.05, 8, 6), surfaces.bulb, 13);
  const dummy = new THREE.Object3D();
  for (let i = 0; i < 13; i++) {
    const point = curve.getPoint((i + .5) / 13);
    dummy.position.set(point.x, point.y - .08, point.z);
    dummy.scale.setScalar(i % 2 ? 1 : .82);
    dummy.updateMatrix();
    bulbs.setMatrixAt(i, dummy.matrix);
  }
  bulbs.instanceMatrix.needsUpdate = true;
  parent.add(bulbs);
  for (const [x, z] of [[0, 3.55], [0, -.6], [5.4, -3.6]]) {
    const lamp = new THREE.PointLight('#ffd6a0', 9, 8.5, 2);
    lamp.position.set(x, 2.4, z);
    // 挂在 world 内的 structure 上，切换场景时随 world.clear() 一起移除；
    // 直接 scene.add 会让每次进天台都累积 3 盏灯。
    parent.add(lamp);
  }
}

// ── 远景城市 ────────────────────────────────────────────
function buildSkyline(parent) {
  let seed = 51877;
  const random = () => ((seed = (1664525 * seed + 1013904223) >>> 0) / 4294967296);
  const specs = [];
  for (let i = 0; i < 30; i++) {
    const angle = i / 30 * Math.PI * 2 + (random() - .5) * .16;
    const radius = 26 + random() * 30;
    specs.push({
      x: Math.cos(angle) * radius,
      z: Math.sin(angle) * radius,
      width: 3 + random() * 4.5,
      depth: 3 + random() * 4,
      top: -1 + random() * 12,
    });
  }

  const dummy = new THREE.Object3D();
  const shade = new THREE.Color();
  const bodyMaterial = new THREE.MeshStandardMaterial({ color: '#2c3c4a', roughness: .92, metalness: .06 });
  const bodies = new THREE.InstancedMesh(boxGeometry, bodyMaterial, specs.length);
  const windows = [];
  const beacons = [];
  const palette = [new THREE.Color('#ffd39a'), new THREE.Color('#ffc078'), new THREE.Color('#a9cdf0'), new THREE.Color('#d8e8ff')];

  specs.forEach((spec, index) => {
    dummy.position.set(spec.x, (spec.top - 10) / 2, spec.z);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(spec.width, spec.top + 10, spec.depth);
    dummy.updateMatrix();
    bodies.setMatrixAt(index, dummy.matrix);
    const dark = random() * .14;
    bodies.setColorAt(index, shade.setRGB(.9 - dark, .94 - dark, 1 - dark));

    const rows = Math.floor((spec.top + 8) / .62);
    const towardX = Math.abs(spec.x) >= Math.abs(spec.z);
    const columns = Math.floor((towardX ? spec.depth : spec.width) / .5);
    for (let row = 1; row < rows; row++) {
      for (let column = 0; column < columns; column++) {
        if (random() > .58) continue;
        const offset = (column - (columns - 1) / 2) * .5;
        const y = -8 + row * .62;
        const color = palette[Math.floor(random() * palette.length)];
        if (towardX) {
          windows.push({
            x: spec.x - Math.sign(spec.x) * (spec.width / 2 + .03),
            y, z: spec.z + offset, facing: 'x', color,
          });
        } else {
          windows.push({
            x: spec.x + offset, y,
            z: spec.z - Math.sign(spec.z) * (spec.depth / 2 + .03), facing: 'z', color,
          });
        }
      }
    }
    if (spec.top > 6) beacons.push({ x: spec.x, y: spec.top + .3, z: spec.z });
  });
  bodies.instanceMatrix.needsUpdate = true;
  if (bodies.instanceColor) bodies.instanceColor.needsUpdate = true;
  bodies.castShadow = false;
  parent.add(bodies);

  const windowMaterial = new THREE.MeshBasicMaterial({ color: '#ffffff', toneMapped: false, fog: true });
  const windowMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, .035), windowMaterial, Math.max(1, windows.length));
  windows.forEach((spec, index) => {
    dummy.position.set(spec.x, spec.y, spec.z);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(spec.facing === 'z' ? .24 : .035, .14, spec.facing === 'z' ? .035 : .24);
    dummy.updateMatrix();
    windowMesh.setMatrixAt(index, dummy.matrix);
    windowMesh.setColorAt(index, spec.color);
  });
  windowMesh.instanceMatrix.needsUpdate = true;
  if (windowMesh.instanceColor) windowMesh.instanceColor.needsUpdate = true;
  parent.add(windowMesh);

  const beaconMaterial = new THREE.MeshBasicMaterial({ color: '#ff5a4d', toneMapped: false, fog: true });
  const beaconMesh = new THREE.InstancedMesh(new THREE.SphereGeometry(.12, 8, 6), beaconMaterial, Math.max(1, beacons.length));
  beacons.forEach((spec, index) => {
    dummy.position.set(spec.x, spec.y, spec.z);
    dummy.scale.setScalar(1);
    dummy.rotation.set(0, 0, 0);
    dummy.updateMatrix();
    beaconMesh.setMatrixAt(index, dummy.matrix);
  });
  beaconMesh.instanceMatrix.needsUpdate = true;
  parent.add(beaconMesh);

  return { bodies, windows: windowMesh, windowMaterial, bodyMaterial, beacons: beaconMesh };
}

function buildSeat(scene, seat) {
  const group = new THREE.Group();
  group.position.set(seat.x, 0, seat.z);
  if (seat.axis === 'x') group.rotation.y = seat.facing === 1 ? Math.PI / 2 : -Math.PI / 2;
  else if (seat.facing === -1) group.rotation.y = Math.PI;
  scene.add(group);
  if (seat.style === 'bench') benchSeat(group, 2.6);
  else patioChair(group);
  mergeStaticMeshes(group, { keepGeometries: roofShared.geometries });
  group.traverse(object => {
    if (object.isMesh) object.userData.seats = [seat];
  });
  return group;
}

export function buildRoof(scene) {
  const { floor, tables, tableSize, planters, stair } = rooftopLayout;
  const structure = new THREE.Group();
  structure.name = 'roof-structure';
  scene.add(structure);
  const decor = new THREE.Group();
  decor.name = 'roof-decor';
  scene.add(decor);

  slab(decor, floor, surfaces.deckBase, -.2, .2);
  floorPatch(decor, floor, surfaces.deck, .01);

  for (const wall of rooftopLayout.floor.map((start, index) => [start, rooftopLayout.floor[(index + 1) % rooftopLayout.floor.length]])) {
    railing(structure, wall);
  }
  stairHouse(structure, stair);
  stringLights(structure);

  for (const table of tables) {
    diningTable(decor, table, tableSize);
    parasol(decor, table);
  }
  for (const point of planters) planter(decor, point);

  const seatingTargets = scenes.rooftop.zones[0].seats.map(seat => buildSeat(scene, seat));

  const skyline = new THREE.Group();
  skyline.name = 'roof-skyline';
  scene.add(skyline);
  const city = buildSkyline(skyline);

  mergeStaticMeshes(structure, { keepGeometries: roofShared.geometries });
  mergeStaticMeshes(decor, { keepGeometries: roofShared.geometries });

  return {
    seatingTargets,
    building: structure,
    decor,
    city,
    interactables: [],
    // 天台没有灯开关 / 投影幕；保留同名幂等 setter，loadScene 无需分支。
    features: { update() {}, setLights() {}, setLowered() {} },
  };
}