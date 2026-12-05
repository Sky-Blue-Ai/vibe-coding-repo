import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { bench, benchSeat, conference, deskSeats, desks, floor, meeting, meetingSeats, meetingWalls, planters, workArea } from './layout.js';
import { interactObjects } from './interact.js';
import { makeFinishes, registerFinishTextures } from './finishes.js';
import { createCoffeeCycle, createProjectorToggle, createWaterCycle } from './props.js';
import { mergeStaticMeshes } from './merge.js';
import { zonesShared } from './zones.js';
import { registerAccentMaterial } from './builders/theme.js';

const material = (color, options) => new THREE.MeshStandardMaterial({ color, roughness: .82, ...options });
const surfaces = {
  floor: new THREE.MeshPhysicalMaterial({ color: '#d2cdc3', roughness: .5, clearcoat: .32, clearcoatRoughness: .34, envMapIntensity: .7 }),
  base: material('#343d41', { metalness: .26, roughness: .54 }), trim: material('#9a8064', { metalness: .65, roughness: .35 }),
  meeting: material('#727b68'), carpet: material('#788480'), wall: material('#b3a692', { roughness: .6 }),
  frame: material('#303d40', { metalness: .68, roughness: .34 }),
  glass: new THREE.MeshPhysicalMaterial({
    color: '#b4dadb', transparent: true, opacity: .18, depthWrite: false, side: THREE.DoubleSide,
    metalness: .32, roughness: .12, clearcoat: .8, clearcoatRoughness: .03,
  }),
  wood: material('#d7b49e', { roughness: .5 }), lightWood: material('#fff1df', { roughness: .5 }), navy: material('#263033', { roughness: .55 }),
  chair: material('#9cb0ac'), chrome: material('#9eaaaa', { metalness: .8, roughness: .27 }), seat: material('#b7a289'),
  white: material('#e9e3d5'), screenLight: material('#d4e3fb', { emissive: '#a5cfff', emissiveIntensity: .55, roughness: .32 }),
  // LED 是主题 token 的关键材质之一：S3a 的 setTheme() 会直接改它的颜色。
  led: registerAccentMaterial(new THREE.MeshBasicMaterial({ color: '#ffe2a6', toneMapped: false })),
  brick: material('#9a8168', { roughness: .75 }), soil: material('#342b23'),
  green: material('#456f47', { roughness: .52 }), leaf: material('#7f9a4b', { roughness: .58 }),
};
const boxGeometry = new THREE.BoxGeometry();
const roundedGeometry = new RoundedBoxGeometry(1, 1, 1, 2, .10);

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

function slab(parent, points, surface, y, depth = 0) {
  const boundary = shape(points);
  const mesh = solid(parent, depth ? new THREE.ExtrudeGeometry(boundary, { depth, bevelEnabled: false }) : new THREE.ShapeGeometry(boundary), surface, 0, y, 0);
  mesh.rotation.x = -Math.PI / 2;
  mesh.castShadow = depth > 0;
}

function partition(parent, [[ax, az], [bx, bz]]) {
  const dx = bx - ax, dz = bz - az, length = Math.hypot(dx, dz);
  const wall = new THREE.Group();
  wall.position.set((ax + bx) / 2, 0, (az + bz) / 2);
  wall.rotation.y = -Math.atan2(dz, dx);
  parent.add(wall);
  box(wall, surfaces.wall, 0, .31, 0, length + .12, .62, .2, true);
  box(wall, surfaces.frame, 0, .055, 0, length + .13, .06, .218);
  box(wall, surfaces.frame, 0, .66, 0, length + .14, .08, .20);
  box(wall, surfaces.frame, 0, 1.48, 0, length + .13, .07, .15);
  const pane = box(wall, surfaces.glass, 0, 1.06, 0, length, .8, .014);
  pane.castShadow = false;
  const glazingStrip = box(wall, surfaces.frame, 0, .99, 0, length, .025, .025);
  glazingStrip.castShadow = false;
  const sections = Math.ceil(length / 1.45);
  for (let column = 0; column <= sections; column++) {
    box(wall, surfaces.frame, (column / sections - .5) * length, 1.06, 0, .058, .82, .13);
  }
}

function chair(parent, x, z, facing, conferenceSeat = false) {
  const seatColor = conferenceSeat ? surfaces.seat : surfaces.chair;
  box(parent, surfaces.chrome, x, .25, z, .075, .42, .075, true);
  for (let i = 0; i < 5; i++) {
    const angle = i * Math.PI * 2 / 5;
    const dx = Math.sin(angle), dz = Math.cos(angle);
    const foot = box(parent, surfaces.chrome, x + dx * .105, .085, z + dz * .105, .044, .046, .225, true);
    foot.rotation.y = angle;
    const wheel = solid(parent, wheelGeometry, surfaces.navy, x + dx * .22, .041, z + dz * .22);
    wheel.rotation.z = Math.PI / 2;
  }
  box(parent, seatColor, x, .49, z, .51, .12, .49, true);
  const back = box(parent, seatColor, x, .76, z - facing * .22, .50, .43, .083, true);
  back.rotation.x = -.13 * facing;
  box(parent, surfaces.navy, x, .59, z - facing * .245, .28, .13, .053, true);
}

const wheelGeometry = new THREE.CylinderGeometry(.046, .046, .045, 10);
const mugGeometry = new THREE.CylinderGeometry(.048, .039, .095, 14);
const penCupGeometry = new THREE.CylinderGeometry(.043, .037, .1, 12);
const decor = {
  rust: material('#b26048'), mustard: material('#c9a15a'), sage: material('#789079'),
};

function workstation(parent, { x, z, facing }, seat) {
  box(parent, surfaces.lightWood, x, .82, z, 1.72, .095, .76, true);
  for (const offset of [-.73, .73]) {
    for (const side of [-.28, .28]) box(parent, surfaces.frame, x + offset, .39, z + side, .062, .78, .065, true);
    box(parent, surfaces.frame, x + offset, .66, z, .062, .045, .58, true);
  }
  box(parent, surfaces.frame, x, .73, z + facing * .25, 1.54, .07, .05, true);
  box(parent, surfaces.navy, x, .91, z + facing * .09, .32, .04, .22);
  box(parent, surfaces.navy, x, 1.04, z + facing * .13, .08, .24, .07);
  box(parent, surfaces.navy, x, 1.24, z + facing * .15, .67, .37, .054, true);
  box(parent, surfaces.screenLight, x, 1.25, z + facing * .119, .629, .321, .009, true);
  box(parent, surfaces.white, x, .88, z - facing * .19, .36, .025, .12, true);
  for (let row = 0; row < 3; row++) {
    box(parent, surfaces.trim, x, .895, z - facing * (.153 + row * .029), .313, .0035, .011, true);
  }
  box(parent, surfaces.navy, x + .25, .886, z - facing * .19, .057, .035, .084, true);
  solid(parent, mugGeometry, surfaces.white, x - .52, .915, z + facing * .12);

  // Desk dressing: papers, a pen cup, sticky notes, a succulent and a task lamp.
  const deskFront = z - facing * .18;
  box(parent, surfaces.white, x - .27, .874, deskFront, .26, .012, .18, true).rotation.y = .12;
  box(parent, surfaces.white, x - .25, .886, deskFront - .012, .23, .008, .16, true).rotation.y = -.07;
  box(parent, decor.rust, x - .68, .878, z + facing * .2, .18, .015, .24, true).rotation.y = .05;
  solid(parent, penCupGeometry, surfaces.navy, x + .4, .915, z + facing * .2);
  for (let pen = 0; pen < 3; pen++) {
    const penMesh = solid(parent, penGeometry, pen % 2 ? decor.mustard : surfaces.chrome,
      x + .385 + pen * .014, 1.0, z + facing * .2 - pen * .012);
    penMesh.rotation.z = (pen - 1) * .18;
  }
  succulent(parent, x + .56, .867, deskFront, .95);
  box(parent, decor.mustard, x - .58, .874, deskFront + .02, .075, .004, .075, true).rotation.y = -.24;
  const lampX = x + .61, lampZ = z + facing * .17;
  box(parent, surfaces.trim, lampX, .88, lampZ, .13, .025, .13, true);
  box(parent, surfaces.trim, lampX, 1.035, lampZ, .038, .30, .043, true);
  box(parent, surfaces.led, lampX, 1.18, lampZ, .15, .07, .10, true).castShadow = false;
  chair(parent, seat.x, seat.z, seat.facing);
}

const potGeometry = new THREE.CylinderGeometry(.25, .19, .42, 12);
const soilGeometry = new THREE.CylinderGeometry(.215, .215, .025, 16);
const stemGeometry = new THREE.CylinderGeometry(.018, .03, .64, 7);
const leafGeometry = new THREE.SphereGeometry(1, 8, 5);
const leafClusterMaterial = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: .58 });

// All leaves in one InstancedMesh: a dense plant costs one draw call instead of forty.
function leafCluster(parent, count, place) {
  const cluster = new THREE.InstancedMesh(leafGeometry, leafClusterMaterial, count);
  const dummy = new THREE.Object3D(), color = new THREE.Color();
  for (let i = 0; i < count; i++) {
    const leaf = place(i);
    dummy.position.set(leaf.x, leaf.y, leaf.z);
    dummy.scale.set(leaf.sx, leaf.sy, leaf.sz);
    dummy.rotation.set(leaf.rx, leaf.ry, leaf.rz);
    dummy.updateMatrix();
    cluster.setMatrixAt(i, dummy.matrix);
    cluster.setColorAt(i, color.set(leaf.color));
  }
  cluster.instanceMatrix.needsUpdate = true;
  if (cluster.instanceColor) cluster.instanceColor.needsUpdate = true;
  cluster.castShadow = true;
  cluster.receiveShadow = true;
  parent.add(cluster);
  return cluster;
}

function plant(parent, x, z) {
  solid(parent, potGeometry, surfaces.brick, x, .21, z);
  solid(parent, soilGeometry, surfaces.soil, x, .423, z);
  solid(parent, stemGeometry, surfaces.wood, x, .72, z).rotation.z = -.13;
  leafCluster(parent, 19, i => {
    const angle = i * 2.4, radius = .128 + Math.sin(i * 5.2) * .065;
    return {
      x: x + .055 + Math.cos(angle) * radius, y: .63 + i * .023, z: z + Math.sin(angle) * radius,
      sx: .13, sy: .023, sz: .068,
      rx: .4, ry: -angle, rz: .2 + Math.sin(i * 2.11) * .5,
      color: i % 3 ? surfaces.green.color : surfaces.leaf.color,
    };
  });
}

const tallPotGeometry = new THREE.CylinderGeometry(.29, .22, .56, 14);
const smallPotGeometry = new THREE.CylinderGeometry(.065, .052, .10, 10);
const cupGeometry = new THREE.CylinderGeometry(.038, .032, .075, 12);
const carafeGeometry = new THREE.CylinderGeometry(.072, .066, .24, 14);
const penGeometry = new THREE.CylinderGeometry(.006, .006, .14, 5);
const tableTopGeometry = new THREE.CylinderGeometry(.31, .31, .045, 20);
const bookMaterial = new THREE.MeshStandardMaterial({ roughness: .84 });

// 办公室的长期资源清单：模块级材质/几何体与缓存纹理跨切换复用，
// disposeScene 按这份清单跳过它们，只释放每次 buildOffice 动态创建的对象。
export const officeShared = {
  materials: new Set([
    ...Object.values(surfaces),
    ...Object.values(decor),
    leafClusterMaterial,
    bookMaterial,
    ...zonesShared.materials,
  ]),
  geometries: new Set([
    boxGeometry, roundedGeometry,
    wheelGeometry, mugGeometry, penCupGeometry,
    potGeometry, soilGeometry, stemGeometry, leafGeometry,
    tallPotGeometry, smallPotGeometry, cupGeometry, carafeGeometry, penGeometry, tableTopGeometry,
    ...zonesShared.geometries,
  ]),
  // 与 zones.js 共用同一个 Set：新增区域地签、办公室地签与 finishes 纹理
  // 都会在首次构建时登记进来，disposeScene 统一跳过。
  textures: zonesShared.textures,
};

function succulent(parent, x, y, z, scale = 1) {
  const pot = solid(parent, smallPotGeometry, surfaces.brick, x, y + .05 * scale, z);
  pot.scale.setScalar(scale);
  leafCluster(parent, 7, i => {
    const angle = i * 2.1, radius = .034 * scale;
    return {
      x: x + Math.cos(angle) * radius, y: y + (.105 + (i % 3) * .012) * scale, z: z + Math.sin(angle) * radius,
      sx: .052 * scale, sy: .012 * scale, sz: .027 * scale,
      rx: .55, ry: -angle, rz: .38,
      color: i % 2 ? surfaces.green.color : surfaces.leaf.color,
    };
  });
}

function tallPlant(parent, x, z, scale = 1) {
  const pot = solid(parent, tallPotGeometry, surfaces.brick, x, .28 * scale, z);
  pot.scale.setScalar(scale);
  solid(parent, new THREE.CylinderGeometry(.21, .21, .025, 16), surfaces.soil, x, .557 * scale, z);
  const trunk = solid(parent, new THREE.CylinderGeometry(.026, .042, 1.12, 8), surfaces.wood, x, 1.05 * scale, z);
  trunk.rotation.z = -.05;
  const leaves = [];
  for (let tier = 0; tier < 4; tier++) {
    const count = 6 + tier * 2;
    for (let i = 0; i < count; i++) {
      const angle = i / count * Math.PI * 2 + tier * .7;
      const radius = (.18 + tier * .045) * scale;
      leaves.push({
        x: x + Math.cos(angle) * radius + .05, y: (.78 + tier * .3) * scale + Math.sin(i * 3.1) * .05,
        z: z + Math.sin(angle) * radius,
        sx: .19 * scale, sy: .028 * scale, sz: .1 * scale,
        rx: .26 + tier * .09, ry: -angle, rz: .2 + Math.sin(i * 2.3) * .45,
        color: (i + tier) % 3 ? surfaces.green.color : surfaces.leaf.color,
      });
    }
  }
  leafCluster(parent, leaves.length, i => leaves[i]);
}

function rug(parent, map, x, z, width, depth) {
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, depth),
    new THREE.MeshStandardMaterial({ map, roughness: .93 }));
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.set(x, .014, z);
  mesh.receiveShadow = true;
  parent.add(mesh);
}

function wallArt(parent, map, x, y, z, width, height) {
  const group = new THREE.Group();
  group.position.set(x, y, z);
  group.rotation.y = Math.PI;
  parent.add(group);
  box(group, surfaces.frame, 0, 0, .012, width + .075, height + .075, .042, true);
  const face = new THREE.Mesh(new THREE.PlaneGeometry(width, height),
    new THREE.MeshBasicMaterial({ map, toneMapped: true }));
  face.position.z = .036;
  group.add(face);
}

function corkBoard(parent, map, x, y, z, width, height) {
  const group = new THREE.Group();
  group.position.set(x, y, z);
  group.rotation.y = Math.PI;
  parent.add(group);
  box(group, surfaces.trim, 0, 0, .01, width + .09, height + .09, .034, true);
  const face = new THREE.Mesh(new THREE.PlaneGeometry(width, height),
    new THREE.MeshBasicMaterial({ map, toneMapped: true }));
  face.position.z = .03;
  group.add(face);
}

function wallClock(parent, map, x, y, z) {
  const group = new THREE.Group();
  group.position.set(x, y, z);
  group.rotation.y = Math.PI;
  parent.add(group);
  solid(group, new THREE.CylinderGeometry(.235, .235, .045, 28), surfaces.frame, 0, 0, 0).rotation.x = Math.PI / 2;
  const face = new THREE.Mesh(new THREE.CircleGeometry(.213, 32),
    new THREE.MeshBasicMaterial({ map, toneMapped: true }));
  face.position.z = .028;
  group.add(face);
}

function bookshelf(parent, x, z) {
  const width = 1.5, height = 1.96, depth = .34;
  const group = new THREE.Group();
  group.position.set(x, 0, z);
  parent.add(group);
  for (const side of [-1, 1]) box(group, surfaces.wood, side * (width / 2 - .03), height / 2, 0, .06, height, depth, true);
  box(group, surfaces.frame, 0, height - .02, 0, width, .045, depth);
  box(group, surfaces.frame, 0, .02, 0, width, .04, depth);
  box(group, surfaces.frame, 0, height / 2, .15, width - .08, height - .05, .028);
  const shelfY = [.32, .72, 1.12, 1.5];
  for (const y of shelfY) box(group, surfaces.wood, 0, y, 0, width - .1, .04, depth - .05);

  const books = [];
  const colors = ['#9c5540', '#395b66', '#c19a5c', '#5f7455', '#7c5f76', '#b8ac8e', '#2f4b5c', '#8a6a4c'];
  for (let row = 0; row < 4; row++) {
    let cursor = -width / 2 + .12;
    while (cursor < width / 2 - .14) {
      const bookWidth = .028 + Math.random() * .026;
      const bookHeight = .17 + Math.random() * .1;
      const tilt = Math.random() < .12 ? .14 : 0;
      books.push({
        x: cursor + bookWidth / 2, y: shelfY[row] + bookHeight / 2 + .025, z: .015,
        width: bookWidth, height: bookHeight, depth: .22 - Math.random() * .05,
        color: colors[Math.floor(Math.random() * colors.length)], tilt,
      });
      cursor += bookWidth + .006 + (Math.random() < .1 ? .07 : 0);
    }
  }
  const mesh = new THREE.InstancedMesh(boxGeometry, bookMaterial, books.length);
  const dummy = new THREE.Object3D(), color = new THREE.Color();
  books.forEach((book, index) => {
    dummy.position.set(book.x, book.y, book.z);
    dummy.rotation.set(0, 0, book.tilt);
    dummy.scale.set(book.width, book.height, book.depth);
    dummy.updateMatrix();
    mesh.setMatrixAt(index, dummy.matrix);
    mesh.setColorAt(index, color.set(book.color));
  });
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.castShadow = true;
  group.add(mesh);

  // A couple of horizontal stacks and a trailing plant break up the shelf rhythm.
  for (let i = 0; i < 3; i++) box(group, surfaces.white, -.35 + i * .012, .79 + i * .045, .02, .46, .038, .24, true);
  succulent(group, .42, 1.52, .02, .9);
  const trailing = solid(group, leafGeometry, surfaces.leaf, .55, 1.44, .08);
  trailing.scale.set(.14, .02, .08);
  trailing.rotation.set(.3, .6, .9);
}

function sideTable(parent, x, z) {
  solid(parent, tableTopGeometry, surfaces.wood, x, .52, z);
  solid(parent, new THREE.CylinderGeometry(.035, .045, .49, 10), surfaces.frame, x, .265, z);
  solid(parent, new THREE.CylinderGeometry(.2, .23, .035, 16), surfaces.frame, x, .018, z);
  succulent(parent, x - .07, .545, z + .04, 1.05);
  box(parent, surfaces.navy, x + .11, .558, z - .06, .2, .025, .15, true);
}

function floorLamp(parent, x, z) {
  solid(parent, new THREE.CylinderGeometry(.16, .19, .035, 18), surfaces.frame, x, .018, z);
  solid(parent, new THREE.CylinderGeometry(.022, .026, 1.32, 8), surfaces.frame, x, .68, z);
  solid(parent, new THREE.CylinderGeometry(.21, .26, .3, 18, 1, true), surfaces.white, x, 1.42, z);
  const glow = solid(parent, new THREE.CylinderGeometry(.17, .17, .012, 16), surfaces.led, x, 1.31, z);
  glow.castShadow = false;
}

function consoleTable(parent, x, z) {
  box(parent, surfaces.wood, x, .78, z, 1.0, .05, .32, true);
  for (const side of [-.4, .4]) box(parent, surfaces.frame, x + side, .39, z, .055, .77, .27, true);
  box(parent, surfaces.navy, x - .2, .81, z, .32, .012, .2, true).rotation.y = .08;
  succulent(parent, x + .27, .805, z - .02, 1.1);
  box(parent, surfaces.trim, x - .03, .83, z - .04, .1, .06, .1, true);
}

function meetingDetails(parent, rugMap) {
  rug(parent, rugMap, conference.x, conference.z, 4.3, 2.55);
  // Credenza against the west glazing, with a carafe and a small plant.
  const x = -8.62, z = -2.6;
  box(parent, surfaces.wood, x, .7, z, .38, .06, 1.5, true);
  for (const side of [-.6, .6]) box(parent, surfaces.frame, x, .35, z + side, .34, .68, .05, true);
  box(parent, surfaces.navy, x + .02, .76, z - .2, .3, .015, .4, true);
  solid(parent, carafeGeometry, surfaces.glass, x, .86, z + .35).castShadow = false;
  solid(parent, new THREE.CylinderGeometry(.068, .068, .16, 14), new THREE.MeshPhysicalMaterial({
    color: '#cfe6e2', transparent: true, opacity: .35, roughness: .1, depthWrite: false,
  }), x, .83, z + .35).castShadow = false;
  for (let i = 0; i < 3; i++) solid(parent, cupGeometry, surfaces.white, x - .02, .775, z - .05 + i * .13);
  succulent(parent, x, .73, z - .62, .85);

  // Pendant ring above the conference table.
  const ring = solid(parent, new THREE.TorusGeometry(.56, .026, 8, 40), surfaces.led, conference.x, 2.5, conference.z);
  ring.rotation.x = Math.PI / 2;
  ring.castShadow = false;
  for (let i = 0; i < 3; i++) {
    const angle = i / 3 * Math.PI * 2;
    solid(parent, new THREE.CylinderGeometry(.006, .006, .62, 5), surfaces.frame,
      conference.x + Math.cos(angle) * .46, 2.87, conference.z + Math.sin(angle) * .46).castShadow = false;
  }
}

// Local (session-only) interactables. Each returns a group to raycast plus the
// animation/state handles the render loop drives.
function coffeeMachine(parent, [x, z]) {
  const group = new THREE.Group();
  group.position.set(x, 0, z);
  parent.add(group);
  box(group, surfaces.wood, 0, .425, 0, 1.02, .85, .4, true);
  box(group, surfaces.trim, 0, .865, 0, 1.06, .04, .44, true);
  box(group, surfaces.navy, 0, 1.16, .03, .54, .54, .36, true);
  box(group, surfaces.chrome, 0, 1.39, -.12, .38, .09, .07, true);
  box(group, surfaces.frame, 0, 1.47, .02, .42, .1, .18, true);
  box(group, surfaces.led, -.15, 1.33, -.16, .05, .05, .012, true).castShadow = false;
  box(group, decor.mustard, -.04, 1.33, -.16, .05, .05, .012, true).castShadow = false;
  box(group, surfaces.frame, 0, .905, -.16, .44, .028, .14, true);
  solid(group, mugGeometry, surfaces.white, -.18, .918, -.02);
  solid(group, mugGeometry, surfaces.white, -.06, .918, -.02);

  const cup = solid(group, cupGeometry, surfaces.white, 0, .963, -.16);
  cup.scale.setScalar(.001);
  cup.visible = false;
  const steam = [];
  for (let i = 0; i < 4; i++) {
    const puff = new THREE.Mesh(new THREE.SphereGeometry(.03, 7, 5), new THREE.MeshBasicMaterial({
      color: '#ffe9cf', transparent: true, opacity: 0, depthWrite: false,
      blending: THREE.AdditiveBlending, toneMapped: false,
    }));
    puff.visible = false;
    group.add(puff);
    steam.push(puff);
  }

  const cycle = createCoffeeCycle();
  let starts = 0;
  function start() {
    starts += 1;
    cycle.start();
    cup.visible = true;
    cup.scale.setScalar(cycle.cupScale);
  }
  function update(seconds) {
    const state = cycle.update(seconds);
    cup.scale.setScalar(state.cupScale);
    steam.forEach((puff, index) => {
      const rise = (state.phase * .75 + index * .26) % 1;
      puff.visible = state.steamVisible;
      puff.position.set(Math.sin(state.phase * 3 + index) * .03, .99 + rise * .5, -.16 + Math.cos(state.phase * 2 + index) * .02);
      puff.scale.setScalar(.55 + rise * .9);
      puff.material.opacity = state.steamVisible ? Math.max(0, .32 * (1 - rise)) : 0;
    });
  }
  // active / starts 只用于测试/调试观察动画是否播放（B4 双客户端验证）。
  return {
    group, start, update,
    get active() { return cycle.active; },
    get starts() { return starts; },
  };
}

function waterDispenser(parent, [x, z]) {
  const group = new THREE.Group();
  group.position.set(x, 0, z);
  parent.add(group);
  box(group, surfaces.white, 0, .53, 0, .42, 1.06, .4, true);
  box(group, surfaces.trim, 0, 1.07, 0, .46, .045, .44, true);
  box(group, surfaces.frame, 0, .9, -.21, .3, .035, .06, true);
  box(group, surfaces.chrome, -.1, .82, -.23, .045, .07, .03, true);
  box(group, surfaces.chrome, .1, .82, -.23, .045, .07, .03, true);
  box(group, surfaces.frame, 0, .6975, -.23, .3, .03, .12, true);
  const bottle = solid(group, new THREE.CylinderGeometry(.15, .14, .34, 16), surfaces.glass, 0, 1.27, 0);
  bottle.castShadow = false;
  solid(group, new THREE.CylinderGeometry(.128, .122, .28, 16), new THREE.MeshStandardMaterial({
    color: '#7fb7c7', roughness: .25, metalness: .05, transparent: true, opacity: .8,
  }), 0, 1.26, 0);
  const cup = solid(group, cupGeometry, surfaces.white, 0, .75, -.23);
  cup.scale.setScalar(.001);
  cup.visible = false;
  const stream = solid(group, new THREE.CylinderGeometry(.009, .009, .17, 6), new THREE.MeshBasicMaterial({
    color: '#bce6f0', transparent: true, opacity: .6, depthWrite: false, toneMapped: false,
  }), 0, .86, -.23);
  stream.castShadow = false;
  stream.visible = false;

  const cycle = createWaterCycle();
  function start() {
    cycle.start();
    cup.visible = true;
    cup.scale.setScalar(cycle.cupScale);
    stream.visible = true;
  }
  function update(seconds) {
    const state = cycle.update(seconds);
    cup.scale.setScalar(state.cupScale);
    stream.visible = state.streamVisible;
    if (state.streamVisible) stream.scale.y = state.streamScale;
  }
  return { group, start, update, get active() { return cycle.active; } };
}

function wallSwitch(parent, [x, z]) {
  const group = new THREE.Group();
  group.position.set(x, 1.28, z);
  parent.add(group);
  box(group, surfaces.white, 0, 0, 0, .14, .2, .026, true);
  const rocker = box(group, surfaces.chrome, 0, 0, -.02, .06, .105, .018, true);
  rocker.rotation.x = -.16;
  return { group, setOn(on) { rocker.rotation.x = on ? -.16 : .16; } };
}

// C4：1F 电梯。贴在北墙原有电梯门位置（x=5.5），做出朝南的钢框、
// 楼层指示牌与呼叫按钮；真正的楼层切换由 main.js 复用 C3 协议完成。
function elevatorHall(parent) {
  const group = new THREE.Group();
  group.position.set(5.5, 0, 5.54);
  parent.add(group);
  box(group, surfaces.frame, 0, 1.34, 0, 1.86, 2.68, .18);
  box(group, surfaces.chrome, 0, 1.2, -.1, 1.62, 2.36, .05);
  box(group, surfaces.frame, 0, 1.2, -.13, .028, 2.32, .02);
  box(group, surfaces.frame, 0, .09, -.1, 1.62, .05, .06);

  const panel = new THREE.Group();
  panel.position.set(.7, 2.3, -.12);
  group.add(panel);
  box(panel, surfaces.frame, 0, 0, 0, .34, .19, .04, true);
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(.27, .12),
    new THREE.MeshBasicMaterial({ map: labelTexture('1F', '#ffe9c2'), transparent: true, toneMapped: false }));
  sign.position.z = -.026;
  sign.rotation.y = Math.PI;
  panel.add(sign);

  const button = solid(group, new THREE.CylinderGeometry(.045, .045, .025, 16), surfaces.led, .95, 1.05, -.12);
  button.rotation.x = Math.PI / 2;
  button.castShadow = false;
  box(group, surfaces.frame, .95, 1.05, -.125, .09, .11, .014, true);
  return { group };
}

function projectorScreen(parent, [x, z]) {
  const group = new THREE.Group();
  group.position.set(x, 0, z);
  group.rotation.y = -Math.PI / 2;
  parent.add(group);
  box(group, surfaces.frame, 0, 2.63, 0, 1.92, .075, .1, true);
  box(group, surfaces.frame, -.87, 2.57, .01, .1, .1, .14, true);
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(1.82, 1.1), new THREE.MeshStandardMaterial({
    color: '#e9e4d8', roughness: .78, metalness: .02, side: THREE.DoubleSide,
  }));
  screen.position.set(0, 2.52, .045);
  screen.scale.y = .015;
  group.add(screen);
  const bar = box(group, surfaces.frame, 0, 2.52, .045, 1.86, .035, .05, true);
  bar.visible = false;

  const state = createProjectorToggle();
  function toggle() {
    return state.toggle();
  }
  function update(seconds) {
    const current = state.update(seconds);
    screen.scale.y = Math.max(.015, current.progress);
    screen.position.y = 2.52 - .55 * current.progress;
    bar.position.y = 2.52 - 1.1 * current.progress;
    bar.visible = current.progress > .02;
  }
  return {
    group,
    toggle,
    setLowered: (lowered, options) => state.setLowered(lowered, options),
    update,
    get lowered() { return state.lowered; },
  };
}

// 地签纹理只画一次并缓存；它们和 makeFinishes 一样是长期资源。
const labelTextures = new Map();

function labelTexture(title, color) {
  const key = `${title}|${color}`;
  let texture = labelTextures.get(key);
  if (!texture) {
    const canvas = document.createElement('canvas');
    canvas.width = 768;
    canvas.height = 128;
    const context = canvas.getContext('2d');
    context.fillStyle = color;
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.font = 'bold 70px "PingFang SC", system-ui, sans-serif';
    context.fillText(title, 384, 70, 730);
    texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    labelTextures.set(key, texture);
    officeShared.textures.add(texture);
  }
  return texture;
}

function floorLabel(parent, title, x, z, width, color) {
  const label = new THREE.Mesh(new THREE.PlaneGeometry(width, width / 6),
    new THREE.MeshBasicMaterial({ map: labelTexture(title, color), transparent: true, depthWrite: false }));
  label.position.set(x, .028, z);
  label.rotation.x = -Math.PI / 2;
  parent.add(label);
}

function buildBuilding(scene) {
  const building = new THREE.Group();
  building.name = 'building-interior';
  scene.add(building);

  const height = 3.2;
  const plaster = material('#d5cfbf');
  const concrete = material('#a49c8d');
  const liftSteel = material('#8d959b', { metalness: .65, roughness: .4 });
  const windowGlass = new THREE.MeshPhysicalMaterial({
    color: '#a9cbe4', transparent: true, opacity: .16, depthWrite: false, side: THREE.DoubleSide,
    metalness: 0, roughness: .06, clearcoat: 1, clearcoatRoughness: .06, envMapIntensity: 1.15,
  });
  const ceilingLight = new THREE.MeshBasicMaterial({ color: '#fff0d4', toneMapped: false });
  slab(building, floor, plaster, height, .16);

  floor.forEach(([ax, az], index) => {
    const [bx, bz] = floor[(index + 1) % floor.length];
    const dx = bx - ax, dz = bz - az, length = Math.hypot(dx, dz);
    const wall = new THREE.Group();
    wall.position.set((ax + bx) / 2, 0, (az + bz) / 2);
    wall.rotation.y = -Math.atan2(dz, dx);
    building.add(wall);
    if (index < 5) {
      box(wall, concrete, 0, .29, 0, length + .12, .58, .18);
      box(wall, plaster, 0, 3.02, 0, length + .12, .36, .18);
      box(wall, windowGlass, 0, 1.71, 0, length, 2.26, .028);
      for (const y of [.59, 1.18, 2.84]) box(wall, surfaces.frame, 0, y, 0, length + .12, .045, .19);
      const bays = Math.ceil(length / 1.8);
      for (let i = 0; i <= bays; i++) {
        box(wall, surfaces.frame, (i / bays - .5) * length, 1.71, 0, .075, 2.28, .17);
      }
    } else {
      box(wall, plaster, 0, height / 2, 0, length + .18, height, .18);
      box(wall, concrete, 0, .55, .015, length, 1.1, .18);
    }
    box(wall, surfaces.frame, 0, .065, 0, length + .12, .13, .22);
  });

  for (const x of [5.5, 7.6]) {
    box(building, surfaces.frame, x, 1.12, 5.77, 1.66, 2.25, .15);
    box(building, liftSteel, x, 1.08, 5.68, 1.48, 2.14, .044);
    box(building, surfaces.frame, x, 1.08, 5.65, .023, 2.14, .018);
    box(building, ceilingLight, x, 2.39, 5.76, .27, .055, .07);
    box(building, liftSteel, x + .96, 1.15, 5.77, .10, .23, .07);
  }

  // Recessed strips and the soffit give the low camera a visible ceiling line.
  for (const z of [-3.1, .25, 3.9]) {
    box(building, concrete, .15, 3.125, z + .45, 18.8, .15, .18);
    for (const x of [-6, -1.8, 2.4, 6.6]) {
      box(building, surfaces.frame, x, 3.17, z, 2.65, .06, .27);
      box(building, ceilingLight, x, 3.13, z, 2.5, .025, .17);
    }
  }
  // The reception and pantry pools had point lights but no visible fixture;
  // give each lamp position its own recessed luminaire.
  for (const [x, z] of [[1, 3.1], [8.5, 4.35]]) {
    box(building, surfaces.frame, x, 3.17, z, 1.05, .06, .3);
    box(building, ceilingLight, x, 3.13, z, .96, .025, .2);
  }

  const city = buildCity(building);

  // The existing interior lights model the shadows inside, without a roof shadow over the whole floor.
  building.traverse(object => { object.castShadow = false; });
  building.userData.city = city;
  building.userData.interiorGlow = {
    material: ceilingLight,
    on: new THREE.Color('#fff0d4'),
    off: new THREE.Color('#464b46'),
  };
  // The shell is static: merge by material to cut draw calls (city is instanced).
  mergeStaticMeshes(building, { keepGeometries: officeShared.geometries });
  return building;
}

// A layered skyline behind the glazed walls. Everything is instanced: one draw
// call for tower bodies, one for the lit window grid, one for the far silhouettes.
function buildCity(parent) {
  let seed = 42893;
  const random = () => ((seed = (1664525 * seed + 1013904223) >>> 0) / 4294967296);
  const specs = [];
  // Near and mid towers on the south and east sides, where the glazed walls face.
  for (let i = 0; i < 13; i++) {
    const width = 2 + random() * 2.4, depth = 2 + random() * 2;
    specs.push({
      x: -30 + i * 5.2 + (random() - .5) * 2, z: -12 - random() * 10,
      width, depth, top: -.4 + random() * 4.3, facing: 'z', detail: true,
    });
  }
  for (let i = 0; i < 10; i++) {
    const width = 2 + random() * 2.2, depth = 2 + random() * 2;
    specs.push({
      x: 15.5 + random() * 9, z: -19 + i * 4 + (random() - .5) * 1.8,
      width, depth, top: -.6 + random() * 5.1, facing: 'x', detail: true,
    });
  }
  // Far silhouettes: bigger, fainter blocks that give the skyline depth.
  for (let i = 0; i < 12; i++) {
    const angle = -1.35 + i * .23;
    const radius = 34 + random() * 14;
    specs.push({
      x: Math.sin(angle) * radius, z: -Math.cos(angle) * radius,
      width: 4 + random() * 5, depth: 4 + random() * 4,
      top: 0 + random() * 8, facing: 'z', detail: false,
    });
  }

  const bodies = specs.map(() => null);
  const windows = [];
  const beacons = [];
  const palette = [new THREE.Color('#ffd39a'), new THREE.Color('#ffc078'), new THREE.Color('#a9cdf0'), new THREE.Color('#d8e8ff')];
  specs.forEach((spec, index) => {
    bodies[index] = spec;
    if (!spec.detail) return;
    const rows = Math.floor((spec.top + 4.4) / .55);
    const columns = Math.floor((spec.facing === 'z' ? spec.width : spec.depth) / .46) - 1;
    for (let row = 1; row < rows; row++) {
      for (let column = 0; column < columns; column++) {
        const lit = random();
        const color = lit < .56 ? palette[random() < .72 ? 0 : 1]
          : lit < .78 ? palette[random() < .65 ? 2 : 3]
          : new THREE.Color('#15212b');
        const offset = (column - (columns - 1) / 2) * .46;
        windows.push({
          x: spec.facing === 'z' ? spec.x + offset : spec.x - spec.width / 2 - .02,
          y: -4 + row * .55,
          z: spec.facing === 'z' ? spec.z + spec.depth / 2 + .025 : spec.z + offset,
          facing: spec.facing, color,
        });
      }
    }
    beacons.push({ x: spec.x, y: spec.top + .3, z: spec.z });
  });

  const bodyMaterial = new THREE.MeshStandardMaterial({ color: '#2c3c4a', roughness: .92, metalness: .06 });
  const bodyMesh = new THREE.InstancedMesh(boxGeometry, bodyMaterial, specs.length);
  const dummy = new THREE.Object3D();
  const shade = new THREE.Color();
  specs.forEach((spec, index) => {
    dummy.position.set(spec.x, (spec.top - 9) / 2, spec.z);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(spec.width, spec.top + 9, spec.depth);
    dummy.updateMatrix();
    bodyMesh.setMatrixAt(index, dummy.matrix);
    const dark = random() * .12;
    bodyMesh.setColorAt(index, shade.setRGB(.9 - dark, .94 - dark, 1 - dark));
  });
  bodyMesh.instanceMatrix.needsUpdate = true;
  if (bodyMesh.instanceColor) bodyMesh.instanceColor.needsUpdate = true;
  parent.add(bodyMesh);

  const windowMaterial = new THREE.MeshBasicMaterial({ color: '#ffffff', toneMapped: false, fog: true });
  const windowMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, .035), windowMaterial, windows.length);
  windows.forEach((spec, index) => {
    dummy.position.set(spec.x, spec.y, spec.z);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(spec.facing === 'z' ? .25 : .035, .13, spec.facing === 'z' ? .035 : .25);
    dummy.updateMatrix();
    windowMesh.setMatrixAt(index, dummy.matrix);
    windowMesh.setColorAt(index, spec.color);
  });
  windowMesh.instanceMatrix.needsUpdate = true;
  if (windowMesh.instanceColor) windowMesh.instanceColor.needsUpdate = true;
  parent.add(windowMesh);

  const beaconMaterial = new THREE.MeshBasicMaterial({ color: '#ff5a4d', toneMapped: false, fog: true });
  const beaconMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), beaconMaterial, beacons.length);
  beacons.forEach((spec, index) => {
    dummy.position.set(spec.x, spec.y, spec.z);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(.16, .16, .16);
    dummy.updateMatrix();
    beaconMesh.setMatrixAt(index, dummy.matrix);
  });
  beaconMesh.instanceMatrix.needsUpdate = true;
  parent.add(beaconMesh);

  return { bodies: bodyMesh, windows: windowMesh, windowMaterial, bodyMaterial, beacons: beaconMesh };
}

export function buildOffice(scene) {
  const { stone, wood, weave, screen, rugMeeting, rugLounge, rugEntry, paintings, cork, clock } = makeFinishes();
  // 这 13 张纹理只在首次加载时创建，之后切换场景都复用。
  registerFinishTextures(officeShared.textures);
  surfaces.floor.setValues({ map: stone, roughnessMap: stone });
  for (const finish of [surfaces.wood, surfaces.lightWood]) finish.setValues({ map: wood });
  for (const finish of [surfaces.meeting, surfaces.carpet, surfaces.chair, surfaces.seat]) finish.setValues({ map: weave });
  surfaces.screenLight.setValues({ map: screen, emissiveMap: screen });

  const seating = [];
  // All static decoration lives under one group so it can be merged by material
  // at the end. Seats and interactables stay in their own groups for raycasts.
  const decor = new THREE.Group();
  decor.name = 'static-decor';
  scene.add(decor);
  function seatTarget(seats, build) {
    const group = new THREE.Group();
    scene.add(group);
    build(group);
    // Merge inside each seat group: the group stays an independent raycast
    // target, but a workstation drops from ~30 draw calls to a handful.
    mergeStaticMeshes(group, { keepGeometries: officeShared.geometries });
    for (const mesh of group.children) mesh.userData.seats = seats;
    seating.push(group);
  }
  slab(decor, floor, surfaces.base, -.56, .46);
  slab(decor, floor, surfaces.floor, -.10, .10);
  floor.forEach(([ax, az], index) => {
    const [bx, bz] = floor[(index + 1) % floor.length];
    const dx = bx - ax, dz = bz - az;
    const edgeLight = box(decor, surfaces.led, (ax + bx) / 2, -.22, (az + bz) / 2, Math.hypot(dx, dz) + .025, .021, .029);
    edgeLight.rotation.y = -Math.atan2(dz, dx);
    edgeLight.castShadow = false;
  });
  slab(decor, meeting, surfaces.meeting, .009);
  slab(decor, workArea, surfaces.carpet, .008);
  meetingWalls.forEach(wall => partition(decor, wall));
  box(decor, surfaces.trim, -4.5, .022, 1.2, 1.74, .045, .33);
  seatTarget(meetingSeats, group => {
    box(group, surfaces.wood, conference.x, .85, conference.z, conference.width, .13, conference.depth, true);
    for (const offset of [-1.15, 1.15]) {
      for (const side of [-.44, .44]) box(group, surfaces.frame, conference.x + offset, .41, conference.z + side, .07, .82, .07, true);
      box(group, surfaces.frame, conference.x + offset, .71, conference.z, .07, .06, .94);
    }
    box(group, surfaces.white, -5.25, .92, -2.94, .4, .028, .27, true);
    box(group, surfaces.frame, -6.05, .92, -2.91, .33, .025, .23, true);
    solid(group, mugGeometry, surfaces.white, -6.42, .95, -2.6);
    solid(group, mugGeometry, surfaces.white, -4.7, .95, -3.29);
    box(group, surfaces.trim, -5.6, .917, -2.95, .18, .007, .27, true);
  });
  meetingSeats.forEach(seat => seatTarget([seat], group => chair(group, seat.x, seat.z, seat.facing, true)));
  meetingDetails(decor, rugMeeting);
  desks.forEach((desk, index) => seatTarget([deskSeats[index]], group => workstation(group, desk, deskSeats[index])));
  planters.forEach(([x, z]) => plant(decor, x, z));
  // A rug defines the lounge zone around the bench, on the stone corridor.
  rug(decor, rugLounge, bench.x, bench.z, 3.5, 1.85);
  seatTarget([benchSeat], group => {
    for (const offset of [-1.07, 1.07]) box(group, surfaces.frame, bench.x + offset, .195, bench.z, .09, .39, bench.depth - .1, true);
    box(group, surfaces.wood, bench.x, .385, bench.z, bench.width - .02, .084, bench.depth, true);
    const cushion = (bench.width - .16) / 3;
    for (const index of [-1, 0, 1]) {
      box(group, surfaces.seat, bench.x + index * (cushion + .045), .466, bench.z, cushion, .128, bench.depth - .065, true);
    }
  });
  // Gallery wall, side table and floor lamp around the bench.
  wallArt(decor, paintings[0], -6.55, 1.95, 5.79, .8, .6);
  wallArt(decor, paintings[1], -5.35, 1.95, 5.79, .95, .7);
  wallArt(decor, paintings[2], -4.15, 1.95, 5.79, .8, .6);
  sideTable(decor, -6.95, 4.75);
  floorLamp(decor, -3.85, 5.35);
  tallPlant(decor, -9.55, 4.75, 1.05);

  // Entry wall: corkboard, clock, console and a second painting.
  corkBoard(decor, cork, 2.3, 1.72, 5.79, 1.5, 1.0);
  wallClock(decor, clock, .25, 2.28, 5.79);
  wallArt(decor, paintings[3], 8.9, 1.95, 5.79, .78, .58);
  consoleTable(decor, 8.9, 5.62);
  tallPlant(decor, 9.72, 5.02, 1.1);
  rug(decor, rugEntry, 7.9, 4.05, 2.5, 1.8);

  // Shelving and a corner plant give the corridor a lived-in edge.
  bookshelf(decor, -1.1, 5.62);
  tallPlant(decor, 8.55, -5.4, 1.18);
  tallPlant(decor, -7.8, -3.95, .92);

  // Local interactables: coffee machine, water cooler, light switch, projector screen.
  const interactables = [];
  function interactive(feature, id) {
    feature.group.traverse(object => { object.userData.interact = id; });
    interactables.push(feature.group);
    return feature;
  }
  // 位置唯一来源是 config/scenes/office.json 的 interactables[].center；
  // builder 只负责长什么样，不再维护第二份坐标。
  const centerOf = id => {
    const object = interactObjects[id];
    if (!object) throw new Error(`office 场景缺少互动物件 ${id} 的配置`);
    return object.center;
  };
  const coffee = interactive(coffeeMachine(scene, centerOf('coffee')), 'coffee');
  const water = interactive(waterDispenser(scene, centerOf('water')), 'water');
  const projector = interactive(projectorScreen(scene, centerOf('screen')), 'screen');
  const lightSwitch = interactive(wallSwitch(scene, centerOf('lights')), 'lights');
  const elevator = interactive(elevatorHall(scene), 'elevator');
  const features = {
    coffee, water, projector, elevator,
    setLights: lightSwitch.setOn,
    setLowered: (lowered, options) => projector.setLowered(lowered, options),
    update(seconds) {
      coffee.update(seconds);
      water.update(seconds);
      projector.update(seconds);
    },
  };
  floorLabel(decor, '悉尼歌剧院会议室', -5.9, .43, 4.1, '#e7dfc8');
  floorLabel(decor, '开放工位', 4, -.66, 3, '#efe2c9');
  floorLabel(decor, '走廊入口', 8.28, 4.62, 2.4, '#f3e7d2');
  mergeStaticMeshes(decor, { keepGeometries: officeShared.geometries });
  return { seatingTargets: seating, building: buildBuilding(scene), interactables, features, decor };
}

export function buildAvatar(scene, { color = '#138d77', accent = color, label } = {}) {
  const root = new THREE.Group();
  const body = new THREE.Group();
  body.position.y = .21;
  root.add(body);
  scene.add(root);
  const jacket = material(color);
  const skin = material('#eac5a3');
  const hair = material('#263934');
  // 角色光环跟随主题 accent；外套颜色仍可表达联机时的访客身份色。
  const halo = new THREE.Mesh(new THREE.RingGeometry(.29, .33, 32), new THREE.MeshBasicMaterial({ color: accent, side: THREE.DoubleSide }));
  halo.rotation.x = -Math.PI / 2;
  halo.position.y = .033;
  root.add(halo);
  solid(body, new THREE.CapsuleGeometry(.15, .24, 5, 10), jacket, 0, .68, 0);
  solid(body, new THREE.SphereGeometry(.19, 14, 10), skin, 0, 1.01, 0);
  const hairCap = solid(body, new THREE.SphereGeometry(.193, 14, 10, 0, Math.PI * 2, 0, Math.PI * .57), hair, 0, 1.047, -.018);
  hairCap.rotation.x = -.18;
  for (const x of [-.061, .061]) solid(body, new THREE.SphereGeometry(.018, 6, 5), hair, x, 1.014, .178);
  const legs = [], knees = [], arms = [];
  const limbGeometry = new THREE.CapsuleGeometry(.063, .22, 4, 8);
  const shinGeometry = new THREE.CapsuleGeometry(.055, .18, 4, 8);
  for (const side of [-1, 1]) {
    const leg = new THREE.Group();
    leg.position.set(side * .082, .45, 0);
    solid(leg, limbGeometry, surfaces.navy, 0, -.155, 0);
    const knee = new THREE.Group();
    knee.position.y = -.32;
    solid(knee, shinGeometry, surfaces.navy, 0, -.137, 0);
    box(knee, surfaces.white, 0, -.29, .038, .15, .09, .19);
    leg.add(knee);
    body.add(leg);
    legs.push(leg);
    knees.push(knee);
    const arm = new THREE.Group();
    arm.position.set(side * .197, .78, 0);
    solid(arm, limbGeometry, jacket, 0, -.125, 0).scale.set(.8, .82, .8);
    solid(arm, new THREE.SphereGeometry(.052, 8, 6), skin, 0, -.255, 0);
    body.add(arm);
    arms.push(arm);
  }
  if (label) {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 160;
    const context = canvas.getContext('2d');
    context.fillStyle = '#f8f6e6';
    context.beginPath();
    context.roundRect(5, 6, 502, 148, 22);
    context.fill();
    context.font = '700 88px system-ui, sans-serif';
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.fillStyle = '#17372d';
    const width = context.measureText(label).width;
    if (width > 460) context.font = `700 ${Math.floor(88 * 460 / width)}px system-ui, sans-serif`;
    context.fillText(label, 256, 80);
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    const tag = new THREE.Mesh(new THREE.PlaneGeometry(.36, .115),
      new THREE.MeshBasicMaterial({ map: texture, transparent: true, toneMapped: false }));
    tag.position.set(0, .715, -.155);
    tag.rotation.y = Math.PI;
    body.add(tag);
  }

  function dispose() {
    const geometry = new Set(), materials = new Set();
    root.traverse(object => {
      if (object.isMesh && object.geometry !== boxGeometry) geometry.add(object.geometry);
      if (object.material && !Object.values(surfaces).includes(object.material)) materials.add(object.material);
    });
    for (const item of geometry) item.dispose();
    for (const item of materials) {
      item.map?.dispose();
      item.dispose();
    }
    root.removeFromParent();
  }
  function setColor(color, accentColor = accent) {
    jacket.color.set(color);
    halo.material.color.set(accentColor);
  }

  return { root, body, legs, knees, arms, phase: 0, setColor, dispose };
}

export function poseAvatar(avatar, distance, seat, seconds) {
  avatar.phase += distance * 10;
  const swing = !seat && distance > .0001 ? Math.sin(avatar.phase) * .37 : 0;
  const damp = THREE.MathUtils.damp;
  avatar.body.position.y = damp(avatar.body.position.y, seat ? seat.height - .40 : .21, 16, seconds);
  avatar.legs.forEach((leg, index) => {
    leg.rotation.x = damp(leg.rotation.x, seat ? -Math.PI / 2 : swing * (index ? 1 : -1), 18, seconds);
    const knee = avatar.knees[index];
    knee.rotation.x = damp(knee.rotation.x, seat ? Math.PI / 2 : 0, 18, seconds);
    avatar.arms[index].rotation.x = seat ? -.33 : -leg.rotation.x * .7;
  });
}
