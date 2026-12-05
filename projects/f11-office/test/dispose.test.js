import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { disposeScene } from '../src/dispose.js';
import { officeSceneSharedResources } from '../src/sceneResources.js';
import { furnitureShared } from '../src/builders/furniture.js';

// Node 里没有 DOM canvas；CanvasTexture 只保存 image 引用，不会调用 canvas API，
// 所以用一个最小的 { width, height } 对象就足以验证“透明 CanvasTexture 会被释放”。
function canvasTexture(name) {
  const texture = new THREE.CanvasTexture({ width: 1, height: 1 });
  texture.name = name;
  return texture;
}

function triangleGeometry() {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([
    0, 0, 0, 1, 0, 0, 0, 1, 0,
  ], 3));
  return geometry;
}

test('disposeScene frees InstancedMesh buffers, geometry, material and every texture slot', () => {
  const world = new THREE.Group();

  const map = canvasTexture('map');
  const bump = canvasTexture('bump');
  const ao = canvasTexture('ao');
  const clearcoat = canvasTexture('clearcoat');
  const transmission = canvasTexture('transmission');
  const sheen = canvasTexture('sheen');
  const specular = canvasTexture('specular');
  const env = canvasTexture('env');

  const geometry = triangleGeometry();
  const material = new THREE.MeshPhysicalMaterial({
    map, bumpMap: bump, aoMap: ao, clearcoatMap: clearcoat, transmissionMap: transmission,
    sheenColorMap: sheen, specularColorMap: specular, envMap: env,
    transparent: true,
  });

  const mesh = new THREE.InstancedMesh(geometry, material, 2);
  mesh.setMatrixAt(0, new THREE.Matrix4());
  mesh.setColorAt(0, new THREE.Color('#ffffff'));
  world.add(mesh);

  const counts = { geometry: 0, material: 0, instanced: 0, instanceMatrix: 0, instanceColor: 0 };
  const textures = { map, bump, ao, clearcoat, transmission, sheen, specular, env };
  const textureCounts = Object.fromEntries(Object.keys(textures).map(key => [key, 0]));
  for (const [key, texture] of Object.entries(textures)) {
    texture.addEventListener('dispose', () => { textureCounts[key]++; });
  }
  geometry.addEventListener('dispose', () => counts.geometry++);
  material.addEventListener('dispose', () => counts.material++);
  mesh.instanceMatrix.addEventListener('dispose', () => counts.instanceMatrix++);
  mesh.instanceColor.addEventListener('dispose', () => counts.instanceColor++);
  const originalDispose = mesh.dispose.bind(mesh);
  mesh.dispose = () => { counts.instanced++; originalDispose(); };

  const result = disposeScene(world);

  assert.equal(counts.instanced, 1, 'InstancedMesh.dispose() must be called');
  assert.equal(counts.instanceMatrix, 1, 'instanceMatrix buffer must be released');
  assert.equal(counts.instanceColor, 1, 'instanceColor buffer must be released');
  assert.equal(counts.geometry, 1);
  assert.equal(counts.material, 1);
  for (const [key, count] of Object.entries(textureCounts)) {
    assert.equal(count, 1, `${key} texture must be disposed (not just the legacy six slots)`);
  }
  assert.deepEqual(result, { textures: 8, materials: 1, geometries: 1, instancedMeshes: 1 });
});

test('disposeScene keeps shared module-level materials/geometries/textures', () => {
  const sharedGeometry = triangleGeometry();
  const sharedTexture = canvasTexture('cached-office-finish');
  const sharedMaterial = new THREE.MeshStandardMaterial({ map: sharedTexture });
  const shared = {
    materials: new Set([sharedMaterial]),
    geometries: new Set([sharedGeometry]),
    textures: new Set([sharedTexture]),
  };

  const world = new THREE.Group();
  world.add(new THREE.Mesh(sharedGeometry, sharedMaterial));
  const dynamicTexture = canvasTexture('dynamic-nameplate');
  const dynamicMaterial = new THREE.MeshBasicMaterial({ map: dynamicTexture, transparent: true });
  world.add(new THREE.Mesh(triangleGeometry(), dynamicMaterial));

  let sharedMaterialDisposed = 0, sharedGeometryDisposed = 0, sharedTextureDisposed = 0;
  let dynamicMaterialDisposed = 0, dynamicTextureDisposed = 0, dynamicGeometryDisposed = 0;
  sharedMaterial.addEventListener('dispose', () => sharedMaterialDisposed++);
  sharedGeometry.addEventListener('dispose', () => sharedGeometryDisposed++);
  sharedTexture.addEventListener('dispose', () => sharedTextureDisposed++);
  dynamicMaterial.addEventListener('dispose', () => dynamicMaterialDisposed++);
  dynamicTexture.addEventListener('dispose', () => dynamicTextureDisposed++);
  world.children[1].geometry.addEventListener('dispose', () => dynamicGeometryDisposed++);

  const result = disposeScene(world, shared);

  assert.equal(sharedMaterialDisposed, 0, 'cached material must survive a scene switch');
  assert.equal(sharedGeometryDisposed, 0, 'shared geometry must survive a scene switch');
  assert.equal(sharedTextureDisposed, 0, 'cached CanvasTexture must survive a scene switch');
  assert.equal(dynamicMaterialDisposed, 1);
  assert.equal(dynamicTextureDisposed, 1);
  assert.equal(dynamicGeometryDisposed, 1);
  assert.equal(result.textures, 1);
  assert.equal(result.materials, 1);
  assert.equal(result.geometries, 1);
});

test('five simulated scene switches release every dynamic resource each time', () => {
  const sharedTexture = canvasTexture('cached-finish');
  const sharedGeometry = triangleGeometry();
  const sharedMaterial = new THREE.MeshStandardMaterial({ map: sharedTexture });
  const shared = {
    materials: new Set([sharedMaterial]),
    geometries: new Set([sharedGeometry]),
    textures: new Set([sharedTexture]),
  };
  let sharedDisposed = 0;
  sharedMaterial.addEventListener('dispose', () => sharedDisposed++);
  sharedGeometry.addEventListener('dispose', () => sharedDisposed++);
  sharedTexture.addEventListener('dispose', () => sharedDisposed++);

  for (let cycle = 1; cycle <= 5; cycle++) {
    const world = new THREE.Group();
    world.add(new THREE.Mesh(sharedGeometry, sharedMaterial));

    const geometry = triangleGeometry();
    const texture = canvasTexture(`cycle-${cycle}`);
    const material = new THREE.MeshBasicMaterial({ map: texture, transparent: true });
    const instanced = new THREE.InstancedMesh(geometry, material, 2);
    world.add(instanced);

    let geometryDisposed = 0, textureDisposed = 0, materialDisposed = 0, instanceMatrixDisposed = 0, instancedDisposed = 0;
    geometry.addEventListener('dispose', () => geometryDisposed++);
    texture.addEventListener('dispose', () => textureDisposed++);
    material.addEventListener('dispose', () => materialDisposed++);
    instanced.instanceMatrix.addEventListener('dispose', () => instanceMatrixDisposed++);
    const originalDispose = instanced.dispose.bind(instanced);
    instanced.dispose = () => { instancedDisposed++; originalDispose(); };

    const result = disposeScene(world, shared);
    world.clear();

    assert.equal(instancedDisposed, 1, `cycle ${cycle}: instanced buffers must be released`);
    assert.equal(instanceMatrixDisposed, 1, `cycle ${cycle}: instanceMatrix must be released`);
    assert.equal(geometryDisposed, 1, `cycle ${cycle}: geometry must be released`);
    assert.equal(materialDisposed, 1, `cycle ${cycle}: material must be released`);
    assert.equal(textureDisposed, 1, `cycle ${cycle}: canvas texture must be released`);
    assert.deepEqual(result, { textures: 1, materials: 1, geometries: 1, instancedMeshes: 1 });
  }

  assert.equal(sharedDisposed, 0, 'shared resources must never be disposed by a switch');
});
test('office scene resources retain furniture text textures across a switch', () => {
  // 家具 / 地签文字贴图跨场景保留：office 的长期资源清单必须包含
  // zonesShared.textures（与 furnitureShared.textures 同一个 Set）。
  const texture = canvasTexture('furniture-text');
  furnitureShared.textures.add(texture);
  const material = new THREE.MeshBasicMaterial({ map: texture });
  const world = new THREE.Group();
  world.add(new THREE.Mesh(triangleGeometry(), material));

  let disposed = 0;
  texture.addEventListener('dispose', () => { disposed += 1; });

  const shared = officeSceneSharedResources();
  assert.ok(shared.textures.has(texture), 'office shared resources must include furniture textures');
  const result = disposeScene(world, shared);

  assert.equal(disposed, 0, 'cached furniture texture must survive leaving the office scene');
  assert.equal(result.textures, 0);
  furnitureShared.textures.delete(texture);
  texture.dispose();
});

test('a scene-private texture is still released with the same office shared list', () => {
  const texture = canvasTexture('scene-private');
  const material = new THREE.MeshBasicMaterial({ map: texture });
  const world = new THREE.Group();
  world.add(new THREE.Mesh(triangleGeometry(), material));

  let disposed = 0;
  texture.addEventListener('dispose', () => { disposed += 1; });
  const result = disposeScene(world, officeSceneSharedResources());

  assert.equal(disposed, 1, 'textures not in the shared list must be disposed');
  assert.equal(result.textures, 1);
});
