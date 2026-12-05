import test from 'node:test';
import assert from 'node:assert/strict';
import { scenes, sceneOrder } from '../src/layout.js';
import {
  canWalkInScene, nameChangeCheck, teleportCheck,
} from '../src/roomRules.js';
import { sceneNavigations } from '../src/navigation.js';

// S2b 宿主命令的纯逻辑：改名清洗 / 超长拒绝、传送授权位与可走校验。
// 服务端与客户端 SDK 共用这些函数，测试不需要启动房间或浏览器。

test('set-name reuses visitor cleaning and rejects empty or over-long names', () => {
  assert.deepEqual(nameChangeCheck('  张 三  '), { ok: true, name: '张 三' });
  // NFC 归一化 + 控制字符剔除，与 join 的 cleanVisitorName 一致。
  assert.deepEqual(nameChangeCheck('A\u0000B'), { ok: true, name: 'AB' });
  assert.deepEqual(nameChangeCheck('访客'.repeat(6)), { ok: true, name: '访客'.repeat(6) });

  for (const value of ['', '   ', '\u0000', null, undefined, 42]) {
    assert.deepEqual(nameChangeCheck(value), { ok: false, reason: 'invalid-name' });
  }
  // 12 个字符是上限；第 13 个字符必须拒绝而不是静默截断。
  assert.equal(nameChangeCheck('名'.repeat(12)).ok, true);
  assert.deepEqual(nameChangeCheck('名'.repeat(13)), { ok: false, reason: 'invalid-name' });
  // 按码点计数：emoji 不会被算成两个字符。
  assert.equal(nameChangeCheck('🙂'.repeat(12)).ok, true);
  assert.deepEqual(nameChangeCheck('🙂'.repeat(13)), { ok: false, reason: 'invalid-name' });
});

test('teleport defaults to not-authorized regardless of coordinates', () => {
  const [x, z] = scenes.office.spawn;
  assert.deepEqual(
    teleportCheck({ allowTeleport: false, sceneId: 'office', x, z }),
    { ok: false, reason: 'not-authorized' },
  );
  // 授权位关闭时连非法场景 / 非法坐标也先返回 not-authorized，避免探测。
  assert.equal(teleportCheck({
    allowTeleport: false, sceneId: 'lobby', x: 999, z: 999,
  }).reason, 'not-authorized');
});

test('teleport validates scene whitelist before walkability', () => {
  assert.deepEqual(
    teleportCheck({ allowTeleport: true, sceneId: 'lobby', x: 0, z: 0 }),
    { ok: false, reason: 'bad-scene' },
  );
  assert.deepEqual(
    teleportCheck({ allowTeleport: true, sceneId: 'toString', x: 0, z: 0 }),
    { ok: false, reason: 'bad-scene' },
  );
});

test('teleport accepts only walkable points in the selected scene', () => {
  for (const sceneId of sceneOrder) {
    const [x, z] = scenes[sceneId].spawn;
    assert.equal(canWalkInScene(sceneId, x, z), true);
    assert.deepEqual(
      teleportCheck({ allowTeleport: true, sceneId, x, z }),
      { ok: true, sceneId, x, z },
    );
    // 越界点：每个场景的导航都拒绝。
    assert.equal(canWalkInScene(sceneId, 999, 999), false);
    assert.deepEqual(
      teleportCheck({ allowTeleport: true, sceneId, x: 999, z: 999 }),
      { ok: false, reason: 'not-walkable' },
    );
    // NaN / Infinity / 字符串坐标一律拒绝。
    for (const bad of [NaN, Infinity, '1', null]) {
      assert.equal(teleportCheck({
        allowTeleport: true, sceneId, x: bad, z,
      }).reason, 'not-walkable');
    }
  }

  // 从导航直接找一个不可走点（墙内 / 家具内），确认不是只靠越界判断。
  const nav = sceneNavigations.office;
  const [sx, sz] = scenes.office.spawn;
  const wall = [[sx - 2, sz - 2], [sx + 2, sz - 2], [sx, sz + 2], [sx - 2, sz + 2]]
    .find(([x, z]) => !nav.canWalk(x, z));
  if (wall) {
    assert.deepEqual(
      teleportCheck({ allowTeleport: true, sceneId: 'office', x: wall[0], z: wall[1] }),
      { ok: false, reason: 'not-walkable' },
    );
  }
});

test('teleport validates against the selected scene navigation', () => {
  // 每个场景用自己的导航实例；同一坐标在两个场景可以有不同结果，
  // 因此断言的是「按目标场景校验」，而不是跨场景坐标必然不可走。
  for (const sceneId of sceneOrder) {
    const [x, z] = scenes[sceneId].spawn;
    assert.equal(sceneNavigations[sceneId].canWalk(x, z), true);
    assert.deepEqual(teleportCheck({
      allowTeleport: true, sceneId, x, z,
    }), { ok: true, sceneId, x, z });
  }
});