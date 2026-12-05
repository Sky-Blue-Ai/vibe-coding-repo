import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { zones } from './layout.js';
import { buildZoneFurniture, furnitureShared } from './builders/furniture.js';
import { mergeStaticMeshes } from './merge.js';

// 新增区域的程序化几何体。数据全部来自 layout.js 的 zones，
// 这里只负责“长什么样”，不重复维护碰撞或座位清单。
const material = (color, options) => new THREE.MeshStandardMaterial({ color, roughness: .82, ...options });
const surfaces = {
  frame: material('#303d40', { metalness: .6, roughness: .38 }),
  trim: material('#9a8064', { metalness: .55, roughness: .4 }),
  wood: material('#d7b49e', { roughness: .55 }),
  fabric: material('#93a8a2', { roughness: .92 }),
  fabricDark: material('#6f8580', { roughness: .92 }),
  chrome: material('#9eaaaa', { metalness: .8, roughness: .27 }),
  cushion: material('#b7a289', { roughness: .9 }),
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
// 家具注册表（builders/furniture.js）与座位共享同一份集合；textures 直接
// 引用 furnitureShared.textures，这样构建期才生成的文字贴图也会被保护。
// 直接扩充家具注册表的 Set（而不是复制），这样构建期才按 item.color 新建
// 的材质也会被 disposeScene 视为长期资源。座位 / 隔断的材质与几何同样加入。
for (const surface of Object.values(surfaces)) furnitureShared.materials.add(surface);
for (const geometry of [
  boxGeometry, roundedGeometry, postGeometry, baseGeometry,
  stoolSeatGeometry, stoolPostGeometry, stoolBaseGeometry, footrestGeometry,
]) furnitureShared.geometries.add(geometry);

export const zonesShared = {
  materials: furnitureShared.materials,
  geometries: furnitureShared.geometries,
  textures: furnitureShared.textures,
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

// zoneList 默认取办公室场景的 zones；测试 / 新空间可传入自己的一份配置，
// 构建路径完全由 JSON 驱动，不需要在这里登记新的区域。
export function buildZones(scene, zoneList = zones) {
  const building = new THREE.Group();
  building.name = 'zone-partitions';
  scene.add(building);
  // Furniture is decorative but stays visible in the overview, unlike the
  // partitions; merging it by material keeps its draw calls low.
  const furniture = new THREE.Group();
  furniture.name = 'zone-furniture';
  scene.add(furniture);
  const seatingTargets = [];

  for (const zone of zoneList) {
    if (zone.build !== 'zones') continue;
    floorPatch(scene, zone.floor, material(zone.map.fill, { roughness: .9 }), .01);
    for (const area of zone.areas ?? []) {
      floorPatch(scene, area.polygon, material(area.fill, { roughness: .95 }), .014);
    }
    for (const wall of zone.walls ?? []) partition(building, wall);
    // 家具整体交给注册表；未知 kind 在这里抛错并带 zone id / 索引。
    buildZoneFurniture(furniture, zone);
    for (const seat of zone.seats ?? []) seatingTargets.push(buildSeat(scene, seat));
    for (const label of zone.labels ?? []) floorLabel(scene, label);
  }

  mergeStaticMeshes(building, { keepGeometries: zonesShared.geometries });
  mergeStaticMeshes(furniture, { keepGeometries: zonesShared.geometries });
  return { seatingTargets, building, furniture };
}