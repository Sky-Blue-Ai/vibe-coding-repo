import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultInteractStateFor } from '../src/interact.js';
import {
  applyInteractState, debugInteractState, localInteractResponse, syncSceneInteractState,
} from '../src/interactView.js';

// B4 修复：灯 / 投影幕的视觉应用是纯逻辑，与 three / DOM 无关。
// 用记录调用的假对象验证「状态不同才触发、setter 幂等、场景重建无条件对齐」。

function recorder() {
  const calls = [];
  return {
    calls,
    lighting: { setInterior: on => calls.push(['interior', on]) },
    features: {
      setLights: on => calls.push(['lights', on]),
      setLowered: (lowered, options) => calls.push(['lowered', lowered, options?.immediate === true]),
    },
  };
}

test('applyInteractState only calls setters for fields that actually changed', () => {
  const { calls, lighting, features } = recorder();
  const previous = { ...defaultInteractStateFor('office') };

  const lightsOff = applyInteractState(previous, { lights: false }, { lighting, features });
  assert.deepEqual(lightsOff, { lights: false, screen: false });
  assert.deepEqual(calls, [['interior', false], ['lights', false]]);

  calls.length = 0;
  const lowered = applyInteractState(lightsOff, { screen: true }, { lighting, features });
  assert.deepEqual(lowered, { lights: false, screen: true });
  assert.deepEqual(calls, [['lowered', true, false]], 'runtime change should animate, not snap');

  // 服务端 schema 回显与广播内容相同：状态未变，既不新建对象也不重复动画。
  calls.length = 0;
  const again = applyInteractState(lowered, { lights: false, screen: true }, { lighting, features });
  assert.equal(again, lowered);
  assert.deepEqual(calls, []);
});

test('applyInteractState ignores missing fields, unknown objects and null state', () => {
  const { calls, lighting, features } = recorder();
  const previous = { lights: true, screen: true };
  assert.equal(applyInteractState(previous, null, { lighting, features }), previous);
  assert.equal(applyInteractState(previous, {}, { lighting, features }), previous);
  // 未声明的物件 / 非布尔值不会进入状态表，也不会触发视觉。
  assert.equal(applyInteractState(previous, { coffee: true, toString: true }, { lighting, features }), previous);
  assert.equal(applyInteractState(previous, { lights: 'off' }, { lighting, features }), previous);
  assert.deepEqual(calls, []);
});

test('loadScene restore is unconditional and snaps the projector immediately', () => {
  const { calls, lighting, features } = recorder();
  // 单机切到天台再切回办公室：投影幕是降下的，新场景没有旧视觉，
  // 必须直接对齐，而不是依赖 toggle / 联机状态。
  syncSceneInteractState({ lights: false, screen: true }, { lighting, features });
  assert.deepEqual(calls, [
    ['interior', false],
    ['lights', false],
    ['lowered', true, true],
  ]);

  calls.length = 0;
  syncSceneInteractState({ lights: true, screen: false }, { lighting, features });
  assert.deepEqual(calls, [
    ['interior', true],
    ['lights', true],
    ['lowered', false, true],
  ]);

  // 天台没有状态物件：无条件调用是安全的，不应触发任何视觉。
  calls.length = 0;
  syncSceneInteractState({}, { lighting, features });
  assert.deepEqual(calls, []);
});

test('unknown state objects update the table without a visual or throwing', () => {
  const { calls, lighting, features } = recorder();
  // 配置里新增了 state 物件、但还没有注册动画（stateVisuals 里没有）：
  // 状态仍然保存并参与同步 / 回滚，只是没有额外视觉。
  const previous = { lights: true, screen: false, exhibit: false };
  const next = applyInteractState(previous, { exhibit: true }, { lighting, features });
  assert.deepEqual(next, { lights: true, screen: false, exhibit: true });
  assert.deepEqual(calls, []);

  calls.length = 0;
  assert.doesNotThrow(() => syncSceneInteractState({ exhibit: true }, { lighting, features }));
  assert.deepEqual(calls, []);
});

test('debug aliases only exist when the corresponding state key is declared', () => {
  // 办公室 / 2F：有 lights / screen 才输出旧别名。
  assert.deepEqual(debugInteractState({ lights: false, screen: true }), {
    lights: false, screen: true, lightsOn: false, screenLowered: true,
  });
  assert.deepEqual(debugInteractState({ lights: true }), { lights: true, lightsOn: true });
  // 天台没有 state 物件：空表就是空表，不凭空派生「默认状态」别名。
  assert.deepEqual(debugInteractState({}), {});
  assert.deepEqual(debugInteractState(undefined), {});
});

test('online pulses are not played optimistically; offline they are', () => {
  assert.deepEqual(localInteractResponse('coffee', { online: true }), { playPulse: false, applyState: false });
  assert.deepEqual(localInteractResponse('water', { online: true }), { playPulse: false, applyState: false });
  assert.deepEqual(localInteractResponse('coffee', { online: false }), { playPulse: true, applyState: false });

  // 持久状态在线时仍乐观应用，服务端拒绝后由 interact-result 回滚。
  assert.deepEqual(localInteractResponse('lights', { online: true }), { playPulse: false, applyState: true });
  assert.deepEqual(localInteractResponse('screen', { online: false }), { playPulse: false, applyState: true });
  assert.deepEqual(localInteractResponse('desk', { online: true }), { playPulse: false, applyState: false });

  // 2F 的 lights 也按当前场景解析；1F 的 coffee 不能被 2F 场景误判。
  assert.deepEqual(
    localInteractResponse('lights', { online: true, sceneId: 'office-2f' }),
    { playPulse: false, applyState: true },
  );
  assert.deepEqual(
    localInteractResponse('coffee', { online: true, sceneId: 'office-2f' }),
    { playPulse: false, applyState: false },
  );
});