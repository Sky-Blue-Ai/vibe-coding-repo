import * as THREE from 'three';

// 昼夜色板与插值。做成纯函数，finishes.js 只负责把结果写进灯光，
// 测试可以直接断言采样值（不涉及 canvas / WebGL）。
const tone = (hour, values) => ({
  ...values,
  hour,
  key: new THREE.Color(values.key),
  position: new THREE.Vector3(...values.position),
  hemiSky: new THREE.Color(values.hemiSky),
  hemiGround: new THREE.Color(values.hemiGround),
  fog: new THREE.Color(values.fog),
  skyTint: new THREE.Color(values.skyTint),
  dayTint: new THREE.Color(values.dayTint),
});

export const toneStops = [
  tone(0, {
    key: '#7fa8e0', keyIntensity: .82, position: [-6, 16, -4], hemiSky: '#54749d', hemiGround: '#382b23', hemiIntensity: .4,
    fog: '#08111d', skyTint: '#6b88ad', daySky: 0, dayTint: '#8aa0ba', stars: .85, environment: .18, city: 1.18, interior: .95,
  }),
  tone(7, {
    key: '#ffd2a6', keyIntensity: 1.75, position: [13, 10, -13], hemiSky: '#ffd9be', hemiGround: '#715743', hemiIntensity: .95,
    fog: '#6b5e63', skyTint: '#ffd3b9', daySky: .55, dayTint: '#ffd9bb', stars: 0, environment: .48, city: .55, interior: .8,
  }),
  tone(12, {
    key: '#fff6e6', keyIntensity: 2.15, position: [2, 21, -6], hemiSky: '#dcecff', hemiGround: '#8a7358', hemiIntensity: 1.15,
    fog: '#9dabb8', skyTint: '#f2f8ff', daySky: 1, dayTint: '#ffffff', stars: 0, environment: .72, city: .3, interior: .55,
  }),
  tone(18, {
    key: '#c2d9f5', keyIntensity: 1.42, position: [-8, 15, -9], hemiSky: '#a8c8e6', hemiGround: '#7a5638', hemiIntensity: 1,
    fog: '#1e2c3a', skyTint: '#dfe9ff', daySky: 0, dayTint: '#ffffff', stars: 0, environment: .42, city: 1, interior: 1,
  }),
  tone(22, {
    key: '#8fb4e8', keyIntensity: .88, position: [-4, 17, -2], hemiSky: '#4f7098', hemiGround: '#352821', hemiIntensity: .38,
    fog: '#0a1420', skyTint: '#5f7ea4', daySky: 0, dayTint: '#ffffff', stars: .9, environment: .2, city: 1.18, interior: 1,
  }),
  tone(24, {
    key: '#7fa8e0', keyIntensity: .82, position: [-6, 16, -4], hemiSky: '#54749d', hemiGround: '#382b23', hemiIntensity: .4,
    fog: '#08111d', skyTint: '#6b88ad', daySky: 0, dayTint: '#8aa0ba', stars: .85, environment: .18, city: 1.18, interior: .95,
  }),
];

const scalars = ['keyIntensity', 'hemiIntensity', 'daySky', 'stars', 'environment', 'city', 'interior'];

// 把 hour 处的插值写入 out（复用 Color / Vector3，避免每帧分配）。
export function sampleTone(hour, out = {}) {
  const value = ((hour % 24) + 24) % 24;
  let a = toneStops[0], b = toneStops[toneStops.length - 1];
  for (let i = 0; i < toneStops.length - 1; i++) {
    if (value >= toneStops[i].hour && value <= toneStops[i + 1].hour) {
      a = toneStops[i];
      b = toneStops[i + 1];
      break;
    }
  }
  const t = b.hour === a.hour ? 0 : (value - a.hour) / (b.hour - a.hour);
  out.hour = value;
  out.key = (out.key ?? new THREE.Color()).copy(a.key).lerp(b.key, t);
  out.position = (out.position ?? new THREE.Vector3()).copy(a.position).lerp(b.position, t);
  out.hemiSky = (out.hemiSky ?? new THREE.Color()).copy(a.hemiSky).lerp(b.hemiSky, t);
  out.hemiGround = (out.hemiGround ?? new THREE.Color()).copy(a.hemiGround).lerp(b.hemiGround, t);
  out.fog = (out.fog ?? new THREE.Color()).copy(a.fog).lerp(b.fog, t);
  out.skyTint = (out.skyTint ?? new THREE.Color()).copy(a.skyTint).lerp(b.skyTint, t);
  out.dayTint = (out.dayTint ?? new THREE.Color()).copy(a.dayTint).lerp(b.dayTint, t);
  for (const key of scalars) out[key] = a[key] + (b[key] - a[key]) * t;
  return out;
}