import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultInteractState } from '../src/interact.js';
import {
  applyInteractState, localInteractResponse, syncSceneInteractState,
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
  const previous = { ...defaultInteractState };

  const lightsOff = applyInteractState(previous, { lightsOn: false }, { lighting, features });
  assert.deepEqual(lightsOff, { lightsOn: false, screenLowered: false });
  assert.deepEqual(calls, [['interior', false], ['lights', false]]);

  calls.length = 0;
  const lowered = applyInteractState(lightsOff, { screenLowered: true }, { lighting, features });
  assert.deepEqual(lowered, { lightsOn: false, screenLowered: true });
  assert.deepEqual(calls, [['lowered', true, false]], 'runtime change should animate, not snap');

  // 服务端 schema 回显与广播内容相同：状态未变，既不新建对象也不重复动画。
  calls.length = 0;
  const again = applyInteractState(lowered, { lightsOn: false, screenLowered: true }, { lighting, features });
  assert.equal(again, lowered);
  assert.deepEqual(calls, []);
});

test('applyInteractState ignores missing fields and null state', () => {
  const { calls, lighting, features } = recorder();
  const previous = { lightsOn: true, screenLowered: true };
  assert.equal(applyInteractState(previous, null, { lighting, features }), previous);
  assert.equal(applyInteractState(previous, {}, { lighting, features }), previous);
  assert.deepEqual(calls, []);
});

test('loadScene restore is unconditional and snaps the projector immediately', () => {
  const { calls, lighting, features } = recorder();
  // 单机切到天台再切回办公室：投影幕是降下的，新场景没有旧视觉，
  // 必须直接对齐，而不是依赖 toggle / 联机状态。
  syncSceneInteractState({ lightsOn: false, screenLowered: true }, { lighting, features });
  assert.deepEqual(calls, [
    ['interior', false],
    ['lights', false],
    ['lowered', true, true],
  ]);

  calls.length = 0;
  syncSceneInteractState({ lightsOn: true, screenLowered: false }, { lighting, features });
  assert.deepEqual(calls, [
    ['interior', true],
    ['lights', true],
    ['lowered', false, true],
  ]);
});

test('online pulses are not played optimistically; offline they are', () => {
  assert.deepEqual(localInteractResponse('coffee', { online: true }), { playPulse: false, applyState: false });
  assert.deepEqual(localInteractResponse('water', { online: true }), { playPulse: false, applyState: false });
  assert.deepEqual(localInteractResponse('coffee', { online: false }), { playPulse: true, applyState: false });

  // 持久状态在线时仍乐观应用，服务端拒绝后由 interact-result 回滚。
  assert.deepEqual(localInteractResponse('lights', { online: true }), { playPulse: false, applyState: true });
  assert.deepEqual(localInteractResponse('screen', { online: false }), { playPulse: false, applyState: true });
  assert.deepEqual(localInteractResponse('desk', { online: true }), { playPulse: false, applyState: false });
});