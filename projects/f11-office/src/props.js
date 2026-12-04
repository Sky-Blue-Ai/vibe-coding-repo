// 纯状态机：不依赖 three / DOM，方便单元测试。
// office.js 只负责把状态映射到几何体，main.js 负责状态栏文案。

export function periodName(hour) {
  const value = ((hour % 24) + 24) % 24;
  return (value < 5 || value >= 20) ? '夜晚'
    : value < 9 ? '早晨' : value < 15 ? '正午' : '傍晚';
}

// 咖啡机：先注杯，再冒蒸汽；2.3s 后停止，杯子留在满杯状态。
export function createCoffeeCycle({ runFor = 2.3 } = {}) {
  let active = false, phase = 0;
  const state = () => ({
    active,
    phase,
    cupScale: Math.min(1, .05 + phase * 2.4),
    steamVisible: active && phase > .25 && phase < 2.2,
  });
  return {
    start() { active = true; phase = 0; },
    update(seconds) {
      if (!active) return state();
      phase += seconds;
      if (phase > runFor) active = false;
      return state();
    },
    get active() { return active; },
    get phase() { return phase; },
    get cupScale() { return Math.min(1, .05 + phase * 2.4); },
    get steamVisible() { return active && phase > .25 && phase < 2.2; },
  };
}

// 饮水机：接水 1.15s，1.35s 后结束；水柱在接水期间闪动。
export function createWaterCycle({ streamTo = 1.15, runFor = 1.35 } = {}) {
  let active = false, phase = 0;
  const state = () => ({
    active,
    phase,
    cupScale: Math.min(1, .05 + phase * 2),
    streamVisible: active && phase < streamTo,
    streamScale: .6 + Math.sin(phase * 30) * .18,
  });
  return {
    start() { active = true; phase = 0; },
    update(seconds) {
      if (!active) return state();
      phase += seconds;
      if (phase > runFor) active = false;
      return state();
    },
    get active() { return active; },
    get phase() { return phase; },
    get cupScale() { return Math.min(1, .05 + phase * 2); },
    get streamVisible() { return active && phase < streamTo; },
  };
}

// 投影幕：toggle 切换目标，update 用阻尼把进度推向 0/1。
export function createProjectorToggle({ lambda = 5 } = {}) {
  let target = 0, progress = 0;
  const state = () => ({
    target,
    progress,
    lowered: target === 1,
    moving: Math.abs(progress - target) > .001,
  });
  return {
    toggle() { target = target ? 0 : 1; return target; },
    // 幂等 setter：场景重建后直接把目标/进度对齐到权威状态，
    // 避免用 toggle 猜测新旧状态（单机切走再切回时本地没有旧视觉）。
    setLowered(lowered, { immediate = false } = {}) {
      target = lowered ? 1 : 0;
      if (immediate) progress = target;
      return target;
    },
    update(seconds) {
      if (Math.abs(progress - target) < .001) {
        progress = target;
        return state();
      }
      progress += (target - progress) * (1 - Math.exp(-lambda * seconds));
      if (Math.abs(progress - target) < .001) progress = target;
      return state();
    },
    get target() { return target; },
    get progress() { return progress; },
    get lowered() { return target === 1; },
  };
}