// 办公室场景的长期资源清单：模块级材质/几何体与缓存纹理会跨场景、跨切换
// 复用，disposeScene 按这份清单跳过它们。
//
// office 场景还会运行 zones builder，家具注册表在构建期创建的材质与文字贴图
// 都登记在 zonesShared（与 furnitureShared 同一个 Set）。因此 office 的清单
// 必须把 zonesShared 的三类资源并进来；只保留 officeShared.textures 会在
// 切走办公室时把家具 / 地签文字贴图当成场景私有资源 dispose 掉。
//
// 独立模块（只 import DOM 安全的 office / zones，不碰 floor2 / roof 的模块级
// canvas）便于单测直接断言这份策略。
import { officeShared } from './office.js';
import { zonesShared } from './zones.js';

export function officeSceneSharedResources() {
  return {
    materials: new Set([...officeShared.materials, ...zonesShared.materials]),
    geometries: new Set([...officeShared.geometries, ...zonesShared.geometries]),
    textures: new Set([...officeShared.textures, ...zonesShared.textures]),
  };
}
