import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// 把 root 下同一材质的静态网格合并成一个 draw call。
// 跳过 InstancedMesh（本身就是一次 draw call）、多材质和透明材质；
// 座位组与可互动物件由调用方保持独立，不经过这里。
export function mergeStaticMeshes(root) {
  root.updateMatrixWorld(true);
  // Merge into the root's local space so a transformed root (a seat group at
  // its world position, for instance) is not applied twice.
  const inverse = root.matrixWorld.clone().invert();
  const local = new THREE.Matrix4();
  const buckets = new Map();
  root.traverse(object => {
    if (!object.isMesh || object.isInstancedMesh) return;
    if (Array.isArray(object.material) || object.material?.transparent) return;
    if (!object.geometry?.attributes?.position) return;
    const key = object.material.uuid;
    if (!buckets.has(key)) buckets.set(key, { material: object.material, meshes: [] });
    buckets.get(key).meshes.push(object);
  });

  const merged = [];
  for (const { material, meshes } of buckets.values()) {
    if (!meshes.length) continue;
    const geometries = meshes.map(mesh => {
      const clone = mesh.geometry.clone();
      clone.applyMatrix4(local.multiplyMatrices(inverse, mesh.matrixWorld));
      if (!clone.index) return clone;
      const flat = clone.toNonIndexed();
      clone.dispose();
      return flat;
    });
    const geometry = geometries.length === 1
      ? geometries[0]
      : mergeGeometries(geometries, false);
    if (!geometry) {
      if (geometries.length > 1) for (const item of geometries) item.dispose();
      continue;
    }
    if (geometries.length > 1) for (const item of geometries) item.dispose();
    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = meshes.some(item => item.castShadow);
    mesh.receiveShadow = meshes.some(item => item.receiveShadow);
    mesh.matrixAutoUpdate = false;
    for (const item of meshes) item.removeFromParent();
    root.add(mesh);
    merged.push(mesh);
  }
  return merged;
}