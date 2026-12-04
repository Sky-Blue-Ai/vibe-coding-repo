import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createCoffeeCycle, createProjectorToggle, createWaterCycle, periodName,
} from '../src/props.js';
import { sampleTone, toneStops } from '../src/timeOfDay.js';

test('periodName maps every hour to a period', () => {
  assert.equal(periodName(0), '夜晚');
  assert.equal(periodName(4.99), '夜晚');
  assert.equal(periodName(5), '早晨');
  assert.equal(periodName(8.99), '早晨');
  assert.equal(periodName(9), '正午');
  assert.equal(periodName(14.99), '正午');
  assert.equal(periodName(15), '傍晚');
  assert.equal(periodName(19.99), '傍晚');
  assert.equal(periodName(20), '夜晚');
  assert.equal(periodName(23.5), '夜晚');
  // 24 与 0 等价，负数也能归一化。
  assert.equal(periodName(24), '夜晚');
  assert.equal(periodName(-1), '夜晚');
});

test('coffee cycle brews, steams, and finishes full', () => {
  const coffee = createCoffeeCycle();
  assert.equal(coffee.active, false);
  coffee.start();
  assert.equal(coffee.active, true);
  assert.equal(coffee.cupScale, .05);
  assert.equal(coffee.steamVisible, false);

  let state = coffee.update(.5);
  assert.equal(state.active, true);
  assert.equal(state.phase, .5);
  assert.equal(state.steamVisible, true);
  assert.equal(state.cupScale, 1);

  state = coffee.update(2);
  assert.equal(state.active, false);
  assert.equal(state.steamVisible, false);
  assert.equal(state.cupScale, 1);
  // 结束后再 update 不会重新启动。
  assert.equal(coffee.update(1).active, false);
});

test('water cycle runs for about 1.35s and hides the stream early', () => {
  const water = createWaterCycle();
  assert.equal(water.active, false);
  water.start();
  assert.equal(water.active, true);
  assert.equal(water.cupScale, .05);

  let state = water.update(.5);
  assert.equal(state.active, true);
  assert.equal(state.streamVisible, true);
  assert.equal(state.cupScale, 1);

  state = water.update(.8);
  assert.equal(state.phase, 1.3);
  assert.equal(state.active, true);
  assert.equal(state.streamVisible, false);

  state = water.update(.1);
  assert.equal(state.active, false);
  assert.equal(state.streamVisible, false);
  assert.equal(state.cupScale, 1);
});

test('projector toggle dampens between up and down', () => {
  const projector = createProjectorToggle();
  assert.equal(projector.lowered, false);
  assert.equal(projector.progress, 0);
  assert.equal(projector.toggle(), 1);
  assert.equal(projector.lowered, true);

  let state = projector.update(.2);
  assert.equal(state.lowered, true);
  assert.ok(state.progress > 0 && state.progress < 1);
  assert.ok(state.progress < .75);

  state = projector.update(2);
  assert.ok(state.progress > .99);
  assert.equal(state.moving, false);

  assert.equal(projector.toggle(), 0);
  state = projector.update(2);
  assert.equal(state.progress, 0);
  assert.equal(state.lowered, false);
});

test('projector setLowered is idempotent and can snap for scene rebuilds', () => {
  const projector = createProjectorToggle();
  // 运行时只改目标，由 update 阻尼过去。
  assert.equal(projector.setLowered(true), 1);
  assert.equal(projector.lowered, true);
  assert.equal(projector.progress, 0);
  projector.update(.1);
  assert.ok(projector.progress > 0 && projector.progress < 1);
  // 再设一次相同值不会反向或重置进度。
  const progress = projector.progress;
  projector.setLowered(true);
  assert.equal(projector.progress, progress);
  assert.equal(projector.lowered, true);

  // 场景重建：直接吸附到权威状态，不播放「从升起到降下」的过渡。
  const rebuilt = createProjectorToggle();
  rebuilt.setLowered(true, { immediate: true });
  assert.equal(rebuilt.progress, 1);
  assert.equal(rebuilt.lowered, true);
  rebuilt.setLowered(false, { immediate: true });
  assert.equal(rebuilt.progress, 0);
  assert.equal(rebuilt.lowered, false);
  assert.equal(rebuilt.update(.1).progress, 0);
});

test('tone sampling returns stops exactly and blends between them', () => {
  assert.ok(toneStops.length >= 5);
  for (const stop of toneStops) {
    const sampled = sampleTone(stop.hour);
    assert.equal(sampled.hour, stop.hour === 24 ? 0 : stop.hour);
    assert.equal(sampled.key.getHexString(), stop.key.getHexString());
    assert.ok(Math.abs(sampled.keyIntensity - stop.keyIntensity) < 1e-9);
  }

  const noon = sampleTone(12);
  assert.equal(noon.key.getHexString(), 'fff6e6');
  assert.equal(noon.keyIntensity, 2.15);
  assert.equal(noon.daySky, 1);
  assert.equal(noon.stars, 0);

  const midway = sampleTone(15);
  assert.ok(Math.abs(midway.keyIntensity - (2.15 + 1.42) / 2) < 1e-9);
  assert.ok(Math.abs(midway.hemiIntensity - (1.15 + 1) / 2) < 1e-9);
  assert.ok(Math.abs(midway.environment - (.72 + .42) / 2) < 1e-9);
  assert.ok(Math.abs(midway.city - (.3 + 1) / 2) < 1e-9);
  assert.ok(Math.abs(midway.interior - (.55 + 1) / 2) < 1e-9);

  // 24 点回绕到 0 点，与起点一致。
  const wrapped = sampleTone(24);
  assert.equal(wrapped.hour, 0);
  assert.equal(wrapped.key.getHexString(), sampleTone(0).key.getHexString());

  // 复用同一个 out 对象时不会残留上一帧的数据。
  const scratch = {};
  const first = sampleTone(12, scratch);
  const second = sampleTone(0, scratch);
  assert.equal(first, second);
  assert.equal(second.hour, 0);
  assert.equal(second.key.getHexString(), sampleTone(0).key.getHexString());
});