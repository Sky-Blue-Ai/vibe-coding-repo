import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { zones } from './layout.js';
import { mergeStaticMeshes } from './merge.js';

// 新增区域的程序化几何体。数据全部来自 layout.js 的 zones，
// 这里只负责“长什么样”，不重复维护碰撞或座位清单。
const material = (color, options) => new THREE.MeshStandardMaterial({ color, roughness: .82, ...options });
const surfaces = {
  frame: material('#303d40', { metalness: .6, roughness: .38 }),
  trim: material('#9a8064', { metalness: .55, roughness: .4 }),
  wood: material('#d7b49e', { roughness: .55 }),
  counter: material('#c8a887', { roughness: .6 }),
  counterTop: material('#ebe4d6', { roughness: .42 }),
  fabric: material('#93a8a2', { roughness: .92 }),
  fabricDark: material('#6f8580', { roughness: .92 }),
  chrome: material('#9eaaaa', { metalness: .8, roughness: .27 }),
  cushion: material('#b7a289', { roughness: .9 }),
  fridge: material('#e4e7e3', { metalness: .28, roughness: .34 }),
};

const boxGeometry = new THREE.BoxGeometry();
const roundedGeometry = new RoundedBoxGeometry(1, 1, 1, 2, .08);
const postGeometry = new THREE.CylinderGeometry(.04, .055, .42, 10);
const baseGeometry = new THREE.CylinderGeometry(.27, .27, .045, 16);
const stoolSeatGeometry = new THREE.CylinderGeometry(.22, .22, .09, 18);
const stoolPostGeometry = new THREE.CylinderGeometry(.035, .035, .66, 10);
const stoolBaseGeometry = new THREE.CylinderGeometry(.19, .21, .04, 16);
const footrestGeometry = new THREE.TorusGeometry(.16, .014, 6, 18);

// 新增区域的长期资源：模块级材质/几何体与地签纹理在场景切换时复用。
export const zonesShared = {
  materials: new Set(Object.values(surfaces)),
  geometries: new Set([
    boxGeometry, roundedGeometry, postGeometry, baseGeometry,
    stoolSeatGeometry, stoolPostGeometry, stoolBaseGeometry, footrestGeometry,
  ]),
  textures: new Set(),
};

const labelTextures = new Map();

function labelTexture({ text, color }) {
  const key = `${text}|${color}`;
  let texture = labelTextures.get(key);
  if (!texture) {
    const canvas = document.createElement('canvas');
    canvas.width = 768;
    canvas.height = 128;
    const context = canvas.getContext('2d');
    context.fillStyle = color;
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.font = 'bold 64px "PingFang SC", system-ui, sans-serif';
    context.fillText(text, 384, 70, 730);
    texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    labelTextures.set(key, texture);
    zonesShared.textures.add(texture);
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
  mesh.position.y = y;
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

function partition(parent, [[ax, az], [bx, bz]]) {
  const dx = bx - ax, dz = bz - az, length = Math.hypot(dx, dz);
  const wall = new THREE.Group();
  wall.position.set((ax + bx) / 2, 0, (az + bz) / 2);
  wall.rotation.y = -Math.atan2(dz, dx);
  parent.add(wall);
  box(wall, surfaces.frame, 0, .06, 0, length + .08, .12, .2);
  box(wall, surfaces.wood, 0, .5, 0, length, .82, .11, true);
  box(wall, surfaces.trim, 0, .95, 0, length + .06, .07, .2, true);
}

function counter(parent, { x, z, width, depth, height = 1 }) {
  box(parent, surfaces.counter, x, height * .44, z, width, height * .88, depth, true);
  box(parent, surfaces.counterTop, x, height * .88 + .04, z, width + .08, .07, depth + .08, true);
  box(parent, surfaces.frame, x, .055, z, width - .12, .11, depth - .1);
  box(parent, surfaces.trim, x, height * .58, z + depth / 2 + .006, width - .24, .035, .014);
}

// 面朝 +z 的办公椅；座位组会按 facing 整体旋转。
function deskChair(group) {
  solid(group, baseGeometry, surfaces.chrome, 0, .055, 0);
  solid(group, postGeometry, surfaces.chrome, 0, .28, 0);
  box(group, surfaces.fabric, 0, .47, 0, .5, .12, .48, true);
  const back = box(group, surfaces.fabric, 0, .72, -.21, .5, .42, .09, true);
  back.rotation.x = -.1;
}

// 面朝 +z 的休闲沙发椅。
function armchair(group) {
  box(group, surfaces.fabricDark, 0, .4, .02, .66, .16, .6, true);
  box(group, surfaces.cushion, 0, .49, .04, .58, .1, .5, true);
  const back = box(group, surfaces.fabricDark, 0, .72, -.25, .66, .52, .13, true);
  back.rotation.x = -.08;
  for (const side of [-1, 1]) {
    box(group, surfaces.fabricDark, side * .36, .56, .02, .1, .3, .6, true);
    box(group, surfaces.chrome, side * .26, .19, .22, .05, .3, .05, true);
    box(group, surfaces.chrome, side * .26, .19, -.2, .05, .3, .05, true);
  }
}

function fridge(parent, { x, z, width, depth, height = 1.78 }) {
  box(parent, surfaces.fridge, x, height / 2, z, width, height, depth, true);
  box(parent, surfaces.frame, x, height * .58, z + depth / 2 + .005, width - .05, .012, .012);
  box(parent, surfaces.chrome, x - width / 2 + .1, height * .66, z + depth / 2 + .03, .03, .44, .03, true);
}

// 面朝 +z 的高脚凳。
function stool(group) {
  solid(group, stoolBaseGeometry, surfaces.chrome, 0, .04, 0);
  solid(group, stoolPostGeometry, surfaces.chrome, 0, .38, 0);
  solid(group, stoolSeatGeometry, surfaces.cushion, 0, .72, 0);
  const ring = solid(group, footrestGeometry, surfaces.chrome, 0, .3, 0);
  ring.rotation.x = Math.PI / 2;
}

function floorLabel(parent, { text, x, z, width, color }) {
  const label = new THREE.Mesh(new THREE.PlaneGeometry(width, width / 6),
    new THREE.MeshBasicMaterial({ map: labelTexture({ text, color }), transparent: true, depthWrite: false }));
  label.position.set(x, .03, z);
  label.rotation.x = -Math.PI / 2;
  parent.add(label);
}

function buildSeat(scene, seat) {
  const group = new THREE.Group();
  group.position.set(seat.x, 0, seat.z);
  if (seat.facing === -1) group.rotation.y = Math.PI;
  scene.add(group);
  if (seat.style === 'armchair') armchair(group);
  else if (seat.style === 'stool') stool(group);
  else deskChair(group);
  mergeStaticMeshes(group, { keepGeometries: zonesShared.geometries });
  group.traverse(object => {
    if (object.isMesh) object.userData.seats = [seat];
  });
  return group;
}

export function buildZones(scene) {
  const building = new THREE.Group();
  building.name = 'zone-partitions';
  scene.add(building);
  // Furniture is decorative but stays visible in the overview, unlike the
  // partitions; merging it by material keeps its draw calls low.
  const furniture = new THREE.Group();
  furniture.name = 'zone-furniture';
  scene.add(furniture);
  const seatingTargets = [];

  for (const zone of zones) {
    if (zone.build !== 'zones') continue;
    floorPatch(scene, zone.floor, material(zone.map.fill, { roughness: .9 }), .01);
    for (const area of zone.areas ?? []) {
      floorPatch(scene, area.polygon, material(area.fill, { roughness: .95 }), .014);
    }
    for (const wall of zone.walls ?? []) partition(building, wall);
    for (const item of zone.furniture ?? []) {
      if (item.kind === 'counter') counter(furniture, item);
      else if (item.kind === 'fridge') fridge(furniture, item);
    }
    for (const seat of zone.seats ?? []) seatingTargets.push(buildSeat(scene, seat));
    for (const label of zone.labels ?? []) floorLabel(scene, label);
  }

  mergeStaticMeshes(building, { keepGeometries: zonesShared.geometries });
  mergeStaticMeshes(furniture, { keepGeometries: zonesShared.geometries });
  return { seatingTargets, building, furniture };
}