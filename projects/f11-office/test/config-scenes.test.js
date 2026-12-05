import test from 'node:test';
import assert from 'node:assert/strict';
import {
  configHash, configHashOf, sceneOrder, scenes, schemaVersion, spaceConfig,
} from '../src/layout.js';

// S1b：场景数据来自 config/scenes/*.json。加载器会在 import 时用 S1a 的
// validator 校验每份配置；这里只断言加载结果与 configHash 的稳定性契约。

test('scene configs load into the same four-scene registry', () => {
  assert.deepEqual(sceneOrder, ['office', 'office-2f', 'rooftop', 'showroom']);
  assert.equal(schemaVersion, 1);
  assert.equal(spaceConfig.space.defaultScene, 'office');
  for (const id of sceneOrder) {
    const scene = scenes[id];
    assert.equal(scene.id, id);
    assert.ok(scene.zones.length >= 1, `${id} needs zones`);
    assert.ok(['office', 'zones', 'roof', 'floor2'].includes(scene.build), `${id} build`);
    for (const zone of scene.zones) {
      assert.ok(['office', 'zones', 'roof', 'floor2'].includes(zone.build), `${id}/${zone.id} zone build`);
    }
  }
});

test('configHash is a stable 64-bit FNV fingerprint of the merged config', () => {
  assert.match(configHash, /^[0-9a-f]{16}$/);
  assert.equal(configHash, configHashOf(spaceConfig));
  // 对象键顺序不影响结果（部署方重新格式化 JSON 不会误报版本不一致）。
  assert.equal(
    configHashOf({ b: [1, 2], a: { d: 1, c: 2 } }),
    configHashOf({ a: { c: 2, d: 1 }, b: [1, 2] }),
  );
  // 任何内容变化都会得到不同的 hash（客户端 / 服务端据此拒绝混用）。
  assert.notEqual(configHashOf({ a: 1 }), configHashOf({ a: 2 }));
  assert.notEqual(configHashOf({ a: 1 }), configHashOf({ a: 1, b: 0 }));
});