import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createInteractRateLimiter, defaultInteractState, interactAction, interactObjectOrder,
  interactObjects, interactionRadius, interactRadiusOf, nextInteractState,
  validateInteract, withinInteractRange,
} from '../src/interact.js';

// B4：服务端 interact 校验（白名单 / 动作 / 距离 / 限流）都是纯函数，
// 这里逐项覆盖；集成脚本 scripts/check-interact-sync.mjs 再验证双客户端链路。

test('interact whitelist contains exactly the four office objects', () => {
  assert.deepEqual(interactObjectOrder, ['coffee', 'water', 'lights', 'screen']);
  for (const [id, object] of Object.entries(interactObjects)) {
    assert.equal(interactAction(id), object.actions[0]);
    assert.equal(typeof object.label, 'string');
    assert.ok(object.label.length > 0);
    assert.ok(['state', 'pulse'].includes(object.kind));
    assert.equal(object.center.length, 2);
    assert.ok(object.center.every(Number.isFinite));
  }
  assert.equal(interactionRadius, 2.0);
  assert.deepEqual(defaultInteractState, { lightsOn: true, screenLowered: false });
});

test('validateInteract accepts whitelisted objects from their own center', () => {
  for (const [id, object] of Object.entries(interactObjects)) {
    const result = validateInteract({
      objectId: id, action: object.actions[0], x: object.center[0], z: object.center[1],
    });
    assert.equal(result.ok, true, `${id} should be reachable at its center`);
    assert.equal(result.object, object);
  }
});

test('validateInteract rejects unknown objects, actions and bad coordinates', () => {
  const coffee = interactObjects.coffee;
  assert.equal(validateInteract({ objectId: 'desk', action: 'start', x: 3.9, z: 5.58 }).reason, 'unknown-object');
  assert.equal(validateInteract({ objectId: 'toString', action: 'start', x: 3.9, z: 5.58 }).reason, 'unknown-object');
  assert.equal(validateInteract().reason, 'unknown-object');
  assert.equal(validateInteract({ objectId: 'coffee', action: 'toggle', x: coffee.center[0], z: coffee.center[1] }).reason, 'invalid-action');
  assert.equal(validateInteract({ objectId: 'lights', action: 'start', x: 4.5, z: 5.79 }).reason, 'invalid-action');
  assert.equal(validateInteract({ objectId: 'lights', action: 'toggle', x: NaN, z: 5.79 }).reason, 'invalid-pose');
  assert.equal(validateInteract({ objectId: 'screen', action: 'toggle', x: -2.23, z: Infinity }).reason, 'invalid-pose');
});

test('distance check is inclusive at 2m and uses the shared center', () => {
  const [centerX, centerZ] = interactObjects.coffee.center;
  const at = distance => validateInteract({
    objectId: 'coffee', action: 'start', x: centerX, z: centerZ - distance,
  });
  assert.equal(at(interactionRadius).ok, true, 'exactly 2m must be accepted');
  assert.equal(at(interactionRadius + .001).reason, 'too-far');
  assert.equal(at(1.2).ok, true);
  // 远的不是「世界原点」，而是物件中心：入口附近操作咖啡机必须被拒。
  assert.equal(validateInteract({ objectId: 'coffee', action: 'start', x: 0, z: 0 }).reason, 'too-far');
});

test('per-object radius from config overrides the 2m default on client and server', () => {
  const lights = interactObjects.lights;
  const [centerX, centerZ] = lights.center;
  const original = lights.radius;
  // 模拟一份 radius 非 2 的配置：客户端 aim() 与服务端 validateInteract()
  // 都通过 interactRadiusOf / withinInteractRange 读取同一个值。
  lights.radius = 1.25;
  try {
    assert.equal(interactRadiusOf(lights), 1.25);
    assert.equal(withinInteractRange(lights, centerX + 1.25, centerZ), true, 'exactly 1.25m');
    assert.equal(withinInteractRange(lights, centerX + 1.26, centerZ), false);
    assert.equal(
      validateInteract({ objectId: 'lights', action: 'toggle', x: centerX + 1.25, z: centerZ }).ok,
      true,
    );
    assert.equal(
      validateInteract({ objectId: 'lights', action: 'toggle', x: centerX + 1.26, z: centerZ }).reason,
      'too-far',
    );
  } finally {
    if (original === undefined) delete lights.radius;
    else lights.radius = original;
  }
  // 没有配置 radius 的物件仍回退到全局 2m（电梯等代码侧目标）。
  assert.equal(interactRadiusOf({ center: [centerX, centerZ] }, interactionRadius), interactionRadius);
});

test('nextInteractState toggles persistent objects only', () => {
  let state = { ...defaultInteractState };
  state = nextInteractState(state, 'lights');
  assert.deepEqual(state, { lightsOn: false, screenLowered: false });
  state = nextInteractState(state, 'screen');
  assert.deepEqual(state, { lightsOn: false, screenLowered: true });
  state = nextInteractState(state, 'lights');
  assert.deepEqual(state, { lightsOn: true, screenLowered: true });
  // 咖啡机 / 饮水机不改变持久状态，返回同一个对象。
  assert.equal(nextInteractState(state, 'coffee'), state);
  assert.equal(nextInteractState(state, 'water'), state);
});

test('rate limiter allows four interactions per sliding second per client', () => {
  const limiter = createInteractRateLimiter();
  for (let i = 0; i < 4; i++) assert.equal(limiter.allow('a', 0), true, `hit ${i} should pass`);
  assert.equal(limiter.allow('a', 0), false, 'fifth hit in the same instant is dropped');
  assert.equal(limiter.allow('b', 0), true, 'limits are per client');
  assert.equal(limiter.allow('a', 999), false, 'window is still full');

  // 最早一次在 1000ms 时刚好滑出窗口（now - time < windowMs 才算命中）。
  assert.equal(limiter.allow('a', 1000), true);
  limiter.reset('a');
  assert.equal(limiter.allow('a', 1000), true);
});