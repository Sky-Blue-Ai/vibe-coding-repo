import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// 把 root 下同一材质的静态网格合并成一个 draw call。
// 跳过 InstancedMesh（本身就是一次 draw call）、多材质和透明材质；
// 座位组与可互动物件由调用方保持独立，不经过这里。
//
// 必须在首次渲染前调用：合并成功的源 mesh 会被移出场景树，其 geometry
// （不属于 keepGeometries 的）在函数末尾 dispose。此时它们尚未上传 GPU，
// 释放的只是 CPU 端几何数据；若在渲染后调用，会连带丢弃仍被别处引用的
// 模块级共享 geometry，所以模块级几何体要放进 keepGeometries 排除。
export function mergeStaticMeshes(root, { keepGeometries = null } = {}) {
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
  const sourceGeometries = new Set();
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
    for (const item of meshes) {
      item.removeFromParent();
      if (!keepGeometries?.has(item.geometry)) sourceGeometries.add(item.geometry);
    }
    root.add(mesh);
    merged.push(mesh);
  }
  // 所有克隆都已完成后再统一释放，避免同一 geometry 被多个 mesh 复用时提前 dispose。
  for (const geometry of sourceGeometries) geometry.dispose();
  return merged;
}
