import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createInteractRateLimiter, defaultInteractStateFor, interactAction, interactObjectOrder,
  interactObjects, interactionRadius, interactRadiusOf, mergeInteractState, nextInteractState,
  sameInteractState, validateInteract, withinInteractRange,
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
  // 初始值来自配置的 interactables[].initial（灯打开、投影幕升起）。
  assert.equal(interactObjects.lights.initial, true);
  assert.equal(interactObjects.screen.initial, false);
  // 状态表按 objectId 泛化：只有 kind=state 的物件有初始值。
  assert.deepEqual(defaultInteractStateFor('office'), { lights: true, screen: false });
  assert.deepEqual(defaultInteractStateFor('office-2f'), { lights: true });
  assert.deepEqual(defaultInteractStateFor('rooftop'), {});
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

test('nextInteractState toggles any declared state object independently', () => {
  let state = defaultInteractStateFor('office');
  state = nextInteractState(state, 'lights');
  assert.deepEqual(state, { lights: false, screen: false });
  state = nextInteractState(state, 'screen');
  assert.deepEqual(state, { lights: false, screen: true });
  state = nextInteractState(state, 'lights');
  assert.deepEqual(state, { lights: true, screen: true });
  // 两个物件互不影响：只翻转目标键，其余键保持原值。
  assert.deepEqual(nextInteractState({ lights: true, screen: false }, 'screen'), {
    lights: true, screen: true,
  });
  // 咖啡机 / 饮水机（pulse）与未声明键不改变持久状态，返回同一个对象。
  assert.equal(nextInteractState(state, 'coffee'), state);
  assert.equal(nextInteractState(state, 'water'), state);
  assert.equal(nextInteractState(state, 'exhibit-7'), state);
  // 天台没有 state 物件：toggle 不会凭空创建键。
  const rooftop = defaultInteractStateFor('rooftop');
  assert.equal(nextInteractState(rooftop, 'lights'), rooftop);
});

test('mergeInteractState keeps only declared state keys and is identity on no-op', () => {
  const state = defaultInteractStateFor('office');
  // 未声明物件（含原型的 toString）不会写进状态表。
  assert.equal(mergeInteractState(state, { coffee: true, toString: true }, 'office'), state);
  assert.deepEqual(mergeInteractState(state, { lights: false, coffee: true }, 'office'), {
    lights: false, screen: false,
  });
  // 非布尔值同样忽略。
  assert.equal(mergeInteractState(state, { lights: 'off' }, 'office'), state);
  // 同一份快照重复应用是 identity，供联机 15Hz schema 去重使用。
  assert.equal(mergeInteractState(state, { lights: true, screen: false }, 'office'), state);
  assert.equal(sameInteractState(state, { lights: true, screen: false }), true);
  assert.equal(sameInteractState(state, { lights: false, screen: false }), false);
  assert.equal(sameInteractState(undefined, {}), false);
  assert.equal(sameInteractState({}, {}), true);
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