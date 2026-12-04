const EMPTY_SHARED = Object.freeze({
  materials: new Set(),
  geometries: new Set(),
  textures: new Set(),
});

function textureValues(material) {
  const textures = [];
  for (const value of Object.values(material)) {
    if (value?.isTexture) textures.push(value);
  }
  // ShaderMaterial 的贴图放在 uniforms 里；当前场景没有用到，但保持通用。
  if (material.uniforms) {
    for (const uniform of Object.values(material.uniforms)) {
      if (uniform?.value?.isTexture) textures.push(uniform.value);
    }
  }
  return textures;
}

// 释放一个场景 world 持有的 GPU/CPU 资源。
//
// 必须显式调用 InstancedMesh.dispose()：three 的 InstancedMesh 有独立的
// instanceMatrix / instanceColor / morphTexture buffer，geometry.dispose()
// 不会释放它们（WebGLObjects 只在收到 InstancedMesh 的 dispose 事件时移除）。
// 材质贴图也遍历全部纹理属性，而不是固定的 6 个槽位，这样 clearcoatMap /
// transmissionMap / sheenColorMap / specularColorMap / bumpMap / aoMap /
// envMap 等新增槽位不会漏。
//
// shared 是场景的长期资源清单（模块级材质/几何体、缓存的 CanvasTexture）。
// 它们跨场景、跨切换复用，不能在这里 dispose；只释放每次构建动态创建的对象。
export function disposeScene(target, shared = EMPTY_SHARED) {
  const keepMaterials = shared.materials ?? EMPTY_SHARED.materials;
  const keepGeometries = shared.geometries ?? EMPTY_SHARED.geometries;
  const keepTextures = shared.textures ?? EMPTY_SHARED.textures;

  const materials = new Set();
  const geometries = new Set();
  const textures = new Set();
  let instancedMeshes = 0;

  target.traverse(object => {
    if (object.isInstancedMesh) {
      object.dispose();
      instancedMeshes++;
    }
    if (object.geometry && !keepGeometries.has(object.geometry) && !geometries.has(object.geometry)) {
      geometries.add(object.geometry);
      object.geometry.dispose();
    }
    const list = object.material
      ? (Array.isArray(object.material) ? object.material : [object.material])
      : [];
    for (const material of list) {
      if (!material) continue;
      for (const texture of textureValues(material)) {
        if (keepTextures.has(texture) || textures.has(texture)) continue;
        textures.add(texture);
        texture.dispose();
      }
      if (!keepMaterials.has(material) && !materials.has(material)) {
        materials.add(material);
        material.dispose();
      }
    }
  });

  return {
    textures: textures.size,
    materials: materials.size,
    geometries: geometries.size,
    instancedMeshes,
  };
}

// 调试/测试用：统计一个对象树里当前存活的纹理（按 uuid 去重）。
export function countSceneTextures(target) {
  const textures = new Set();
  target.traverse(object => {
    const list = object.material
      ? (Array.isArray(object.material) ? object.material : [object.material])
      : [];
    for (const material of list) {
      for (const texture of textureValues(material ?? {})) textures.add(texture);
    }
  });
  return textures.size;
}