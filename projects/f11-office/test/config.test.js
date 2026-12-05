import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  formatErrors, SUPPORTED_SCHEMA_VERSION, validateSpace,
} from '../src/config/validator.js';

const here = dirname(fileURLToPath(import.meta.url));
const examplesDir = join(here, '..', 'config', 'examples');

function loadExample(name) {
  return JSON.parse(readFileSync(join(examplesDir, name), 'utf8'));
}

function minimal() {
  return structuredClone(loadExample('minimal.json'));
}

function complete() {
  return structuredClone(loadExample('complete.json'));
}

function errorPaths(result) {
  return result.errors.map(({ path }) => path);
}

// 断言错误 path 集合精确相等：既不能少报，也不能因为修一个字段冒出一堆
// 无关的级联错误。错误顺序不参与比较（校验器保留收集顺序）。
function assertInvalid(config, expectedPaths, label) {
  const result = validateSpace(config);
  assert.equal(result.ok, false, `${label}: config should be invalid`);
  const paths = errorPaths(result).slice().sort();
  const expected = [].concat(expectedPaths).slice().sort();
  assert.deepEqual(
    paths,
    expected,
    `${label}: expected errors exactly at [${expected.join(', ')}], got [${paths.join(', ')}]`,
  );
  for (const error of result.errors) {
    assert.equal(typeof error.path, 'string', `${label}: every error needs a string path`);
    assert.ok(error.path.length > 0, `${label}: error path must not be empty`);
    assert.equal(typeof error.message, 'string', `${label}: every error needs a message`);
    assert.ok(error.message.length > 0, `${label}: error message must not be empty`);
  }
  return result;
}

function assertValid(config, label) {
  const result = validateSpace(config);
  assert.deepEqual(result, { ok: true, errors: [] }, `${label}: config should be valid`);
  return result;
}

function closeRing(polygon) {
  return [...polygon.map(point => [...point]), [...polygon[0]]];
}

test('v1 examples are valid and report no errors', () => {
  assert.equal(SUPPORTED_SCHEMA_VERSION, 1);

  for (const example of ['minimal.json', 'complete.json']) {
    assertValid(loadExample(example), example);
  }
});

test('state interactables accept an optional boolean initial value', () => {
  for (const initial of [true, false]) {
    const config = minimal();
    config.scenes[0].zones[0].interactables[0].initial = initial;
    assertValid(config, `interactable initial=${initial}`);
  }
  // 缺省仍是合法配置；消费方按 false / 配置默认值处理。
  const config = minimal();
  delete config.scenes[0].zones[0].interactables[0].initial;
  assertValid(config, 'interactable without initial');
});

test('validator does not mutate the input config', () => {
  const config = complete();
  const snapshot = structuredClone(config);
  validateSpace(config);
  assert.deepEqual(config, snapshot);
});

test('unsupported or malformed schemaVersion fails fast with an actionable path', () => {
  const missing = minimal();
  delete missing.schemaVersion;
  const missingResult = assertInvalid(missing, 'schemaVersion', 'missing version');
  assert.equal(missingResult.errors.length, 1);
  assert.match(missingResult.errors[0].message, /missing/i);
  assert.match(missingResult.errors[0].message, /1/);

  const stringVersion = minimal();
  stringVersion.schemaVersion = '1';
  const stringResult = assertInvalid(stringVersion, 'schemaVersion', 'string version');
  assert.equal(stringResult.errors.length, 1);
  assert.match(stringResult.errors[0].message, /integer/i);

  const fractional = minimal();
  fractional.schemaVersion = 1.5;
  assertInvalid(fractional, 'schemaVersion', 'fractional version');

  const future = minimal();
  future.schemaVersion = 2;
  // 结构本身合法，但版本不受支持：只应返回版本错误，不能静默降级继续读。
  const futureResult = assertInvalid(future, 'schemaVersion', 'future version');
  assert.equal(futureResult.errors.length, 1);
  assert.match(futureResult.errors[0].message, /unsupported schemaVersion 2/);
  assert.match(futureResult.errors[0].message, /supports only schemaVersion 1/);

  const brokenShape = minimal();
  brokenShape.schemaVersion = 2;
  brokenShape.scenes = 'not-an-array';
  const brokenResult = validateSpace(brokenShape);
  assert.equal(brokenResult.ok, false);
  assert.equal(brokenResult.errors.length, 1);
  assert.equal(brokenResult.errors[0].path, 'schemaVersion');
});

test('root must be an object', () => {
  for (const value of [null, [], 'config', 42]) {
    const result = validateSpace(value);
    assert.equal(result.ok, false);
    assert.deepEqual(errorPaths(result), ['$']);
  }
});

test('invalid fixtures report exact paths (structure, enum and unknown fields)', () => {
  const cases = [
    {
      label: 'unknown root field',
      mutate: config => { config.extra = true; },
      path: 'extra',
    },
    {
      label: 'missing scene label',
      mutate: config => { delete config.scenes[0].label; },
      path: 'scenes[0].label',
    },
    {
      label: 'unknown scene field',
      mutate: config => { config.scenes[0].mapTint = '#ffffff'; },
      path: 'scenes[0].mapTint',
    },
    {
      label: 'missing scene destinations',
      mutate: config => { delete config.scenes[0].destinations; },
      path: 'scenes[0].destinations',
    },
    {
      label: 'empty scene destinations',
      mutate: config => { config.scenes[0].destinations = []; },
      path: 'scenes[0].destinations',
    },
    {
      label: 'missing destination id',
      mutate: config => { delete config.scenes[0].destinations[0].id; },
      path: 'scenes[0].destinations[0].id',
    },
    {
      label: 'missing destination point',
      mutate: config => { delete config.scenes[0].destinations[0].point; },
      path: 'scenes[0].destinations[0].point',
    },
    {
      label: 'unknown destination field',
      mutate: config => { config.scenes[0].destinations[0].icon = 'pin'; },
      path: 'scenes[0].destinations[0].icon',
    },
    {
      label: 'unknown camera field',
      mutate: config => { config.scenes[0].camera.zoom = 1; },
      path: 'scenes[0].camera.zoom',
    },
    {
      label: 'unknown camera.follow field',
      mutate: config => { config.scenes[0].camera.follow = { fov: 60 }; },
      path: 'scenes[0].camera.follow.fov',
    },
    {
      label: 'non-positive camera follow distance',
      mutate: config => { config.scenes[0].camera.follow = { followDistance: 0 }; },
      path: 'scenes[0].camera.follow.followDistance',
    },
    {
      label: 'unknown theme field',
      mutate: config => { config.space.theme.tone = 'warm'; },
      path: 'space.theme.tone',
    },
    {
      label: 'unknown brand field',
      mutate: config => { config.space.theme.brand.monogram = 'V'; },
      path: 'space.theme.brand.monogram',
    },
    {
      label: 'non-string brand logo image',
      mutate: config => { config.space.theme.brand.logoImage = 42; },
      path: 'space.theme.brand.logoImage',
    },
    {
      label: 'over-long brand logo URL',
      mutate: config => { config.space.theme.brand.logoUrl = `/${'a'.repeat(3000)}`; },
      path: 'space.theme.brand.logoUrl',
    },
    {
      label: 'dot-dot segment in brand logo URL',
      mutate: config => { config.space.theme.brand.logoUrl = 'logos/../secret.png'; },
      path: 'space.theme.brand.logoUrl',
    },
    {
      label: 'bad theme material color',
      mutate: config => { config.space.theme.materials = { wood: 'oak' }; },
      path: 'space.theme.materials.wood',
    },
    {
      label: 'bad theme material name',
      mutate: config => { config.space.theme.materials = { Wood: '#c09163' }; },
      path: 'space.theme.materials.Wood',
    },
    {
      label: 'unknown scene tour field',
      mutate: config => {
        config.scenes[0].tour = { waypoints: [{ point: [0, 0] }], speed: 1 };
      },
      path: 'scenes[0].tour.speed',
    },
    {
      label: 'empty tour waypoints',
      mutate: config => { config.scenes[0].tour = { waypoints: [] }; },
      path: 'scenes[0].tour.waypoints',
    },
    {
      label: 'unknown tour waypoint field',
      mutate: config => {
        config.scenes[0].tour = { waypoints: [{ point: [0, 0], pause: 2 }] };
      },
      path: 'scenes[0].tour.waypoints[0].pause',
    },
    {
      label: 'non-positive tour dwell',
      mutate: config => {
        config.scenes[0].tour = { waypoints: [{ point: [0, 0], dwell: 0 }] };
      },
      path: 'scenes[0].tour.waypoints[0].dwell',
    },
    {
      label: 'unknown field on a seat',
      mutate: config => { config.scenes[0].zones[0].seats[0].colour = '#ffffff'; },
      path: 'scenes[0].zones[0].seats[0].colour',
    },
    {
      label: 'unknown seat style',
      mutate: config => { config.scenes[0].zones[0].seats[0].style = 'throne'; },
      path: 'scenes[0].zones[0].seats[0].style',
    },
    {
      label: 'unknown seat axis',
      mutate: config => { config.scenes[0].zones[0].seats[0].axis = 'y'; },
      path: 'scenes[0].zones[0].seats[0].axis',
    },
    {
      label: 'invalid seat facing',
      mutate: config => { config.scenes[0].zones[0].seats[0].facing = 0; },
      path: 'scenes[0].zones[0].seats[0].facing',
    },
    {
      label: 'invalid seat id',
      mutate: config => { config.scenes[0].zones[0].seats[0].id = 'Bad Seat'; },
      path: 'scenes[0].zones[0].seats[0].id',
    },
    {
      label: 'unknown furniture kind',
      mutate: config => { config.scenes[0].zones[0].furniture[0].kind = 'hoverboard'; },
      path: 'scenes[0].zones[0].furniture[0].kind',
    },
    {
      label: 'unknown zone build',
      mutate: config => { config.scenes[0].zones[0].build = 'gallery'; },
      path: 'scenes[0].zones[0].build',
    },
    {
      label: 'missing zone build',
      mutate: config => { delete config.scenes[0].zones[0].build; },
      path: 'scenes[0].zones[0].build',
    },
    {
      label: 'unknown area field',
      mutate: config => {
        config.scenes[0].zones[0].areas = [{
          id: 'rug',
          polygon: [[-3, -2], [-1, -2], [-1, 0], [-3, 0]],
          fill: '#ffffff',
          depth: 1,
        }];
      },
      path: 'scenes[0].zones[0].areas[0].depth',
    },
    {
      label: 'bad area fill',
      mutate: config => {
        config.scenes[0].zones[0].areas = [{
          id: 'rug',
          polygon: [[-3, -2], [-1, -2], [-1, 0], [-3, 0]],
          fill: 'orange',
        }];
      },
      path: 'scenes[0].zones[0].areas[0].fill',
    },
    {
      label: 'unknown mapFurniture field',
      mutate: config => {
        config.scenes[0].zones[0].mapFurniture = [{ x: 0, z: 0, width: 1, depth: 1, height: 1 }];
      },
      path: 'scenes[0].zones[0].mapFurniture[0].height',
    },
    {
      label: 'bad mapFurniture color',
      mutate: config => {
        config.scenes[0].zones[0].mapFurniture = [{ x: 0, z: 0, width: 1, depth: 1, color: 'red' }];
      },
      path: 'scenes[0].zones[0].mapFurniture[0].color',
    },
    {
      label: 'unknown interactable kind',
      mutate: config => { config.scenes[0].zones[0].interactables[0].kind = 'ambient'; },
      path: 'scenes[0].zones[0].interactables[0].kind',
    },
    {
      label: 'action does not match interactable kind',
      mutate: config => { config.scenes[0].zones[0].interactables[0].actions = ['start']; },
      path: 'scenes[0].zones[0].interactables[0].actions[0]',
    },
    {
      label: 'empty interactable actions',
      mutate: config => { config.scenes[0].zones[0].interactables[0].actions = []; },
      path: 'scenes[0].zones[0].interactables[0].actions',
    },
    {
      label: 'non-boolean interactable initial',
      mutate: config => { config.scenes[0].zones[0].interactables[0].initial = 'on'; },
      path: 'scenes[0].zones[0].interactables[0].initial',
    },
    {
      label: 'initial on a pulse interactable',
      mutate: config => {
        const item = config.scenes[0].zones[0].interactables[0];
        item.kind = 'pulse';
        item.actions = ['start'];
        item.initial = true;
      },
      path: 'scenes[0].zones[0].interactables[0].initial',
    },
    {
      label: 'invalid boundary enum',
      mutate: config => { config.scenes[0].zones[0].boundary = 'outside'; },
      path: 'scenes[0].zones[0].boundary',
    },
    {
      label: 'invalid build enum',
      mutate: config => { config.scenes[0].build = 'gallery'; },
      path: 'scenes[0].build',
    },
    {
      label: 'bad theme color',
      mutate: config => { config.space.theme.palette.accent = 'orange'; },
      path: 'space.theme.palette.accent',
    },
    {
      label: 'missing brand logoText',
      mutate: config => { delete config.space.theme.brand.logoText; },
      path: 'space.theme.brand.logoText',
    },
    {
      label: 'missing walls array',
      mutate: config => { delete config.scenes[0].zones[0].walls; },
      path: 'scenes[0].zones[0].walls',
    },
    {
      label: 'missing areas array',
      mutate: config => { delete config.scenes[0].zones[0].areas; },
      path: 'scenes[0].zones[0].areas',
    },
    {
      label: 'missing mapFurniture array',
      mutate: config => { delete config.scenes[0].zones[0].mapFurniture; },
      path: 'scenes[0].zones[0].mapFurniture',
    },
    {
      label: 'missing destination label',
      mutate: config => { delete config.scenes[0].zones[0].destination.label; },
      path: 'scenes[0].zones[0].destination.label',
    },
    {
      label: 'unknown map field',
      mutate: config => { config.scenes[0].zones[0].map.strokeWidth = 2; },
      path: 'scenes[0].zones[0].map.strokeWidth',
    },
    {
      label: 'empty zones array',
      mutate: config => { config.scenes[0].zones = []; },
      path: 'scenes[0].zones',
    },
  ];

  for (const { label, mutate, path } of cases) {
    const config = minimal();
    mutate(config);
    assertInvalid(config, path, label);
  }
});

test('invalid fixtures report exact paths (references, uniqueness and geometry)', () => {
  const cases = [
    {
      label: 'defaultScene uses a non-id value',
      mutate: config => { config.space.defaultScene = 'Bad Scene'; },
      path: 'space.defaultScene',
    },
    {
      label: 'defaultScene points at a missing scene',
      mutate: config => { config.space.defaultScene = 'missing-scene'; },
      path: 'space.defaultScene',
    },
    {
      label: 'duplicate scene id',
      mutate: config => { config.scenes.push(structuredClone(config.scenes[0])); },
      path: 'scenes[1].id',
    },
    {
      label: 'duplicate destination id in one scene',
      mutate: config => {
        config.scenes[0].destinations.push(structuredClone(config.scenes[0].destinations[0]));
      },
      path: 'scenes[0].destinations[1].id',
    },
    {
      label: 'duplicate tour waypoint id',
      mutate: config => {
        config.scenes[0].tour = {
          waypoints: [{ id: 'stop', point: [0, 0] }, { id: 'stop', point: [1, 1] }],
        };
      },
      path: 'scenes[0].tour.waypoints[1].id',
    },
    {
      label: 'duplicate zone id in one scene',
      mutate: config => {
        const zone = structuredClone(config.scenes[0].zones[0]);
        // 座位 / 互动物件 id 在整个场景内唯一；隔离掉它们，只留下 zone id 冲突。
        zone.seats = [];
        zone.interactables = [];
        config.scenes[0].zones.push(zone);
      },
      path: 'scenes[0].zones[1].id',
    },
    {
      label: 'duplicate area id in one zone',
      mutate: config => {
        const area = { id: 'rug', polygon: [[-3, -2], [-1, -2], [-1, 0], [-3, 0]], fill: '#ffffff' };
        config.scenes[0].zones[0].areas = [area, structuredClone(area)];
      },
      path: 'scenes[0].zones[0].areas[1].id',
    },
    {
      label: 'duplicate mapFurniture id in one zone',
      mutate: config => {
        const item = { id: 'prop', x: 0, z: 0, width: 1, depth: 1 };
        config.scenes[0].zones[0].mapFurniture = [item, structuredClone(item)];
      },
      path: 'scenes[0].zones[0].mapFurniture[1].id',
    },
    {
      label: 'duplicate seat id in one scene',
      mutate: config => {
        config.scenes[0].zones[0].seats.push(structuredClone(config.scenes[0].zones[0].seats[0]));
      },
      path: 'scenes[0].zones[0].seats[1].id',
    },
    {
      label: 'duplicate interactable id in one scene',
      mutate: config => {
        config.scenes[0].zones[0].interactables.push(
          structuredClone(config.scenes[0].zones[0].interactables[0]),
        );
      },
      path: 'scenes[0].zones[0].interactables[1].id',
    },
    {
      label: 'duplicate obstacle id in one zone',
      mutate: config => {
        config.scenes[0].zones[0].obstacles.push({
          ...structuredClone(config.scenes[0].zones[0].obstacles[0]),
          x: 0,
          z: 0,
        });
      },
      path: 'scenes[0].zones[0].obstacles[1].id',
    },
    {
      label: 'duplicate furniture id in one zone',
      mutate: config => {
        config.scenes[0].zones[0].furniture[0].id = 'prop';
        config.scenes[0].zones[0].furniture.push(
          structuredClone(config.scenes[0].zones[0].furniture[0]),
        );
      },
      path: 'scenes[0].zones[0].furniture[1].id',
    },
    {
      label: 'polygon with fewer than 3 points',
      mutate: config => { config.scenes[0].zones[0].floor = [[-4, -3], [4, -3]]; },
      path: 'scenes[0].zones[0].floor',
    },
    {
      label: 'zero-area polygon',
      mutate: config => {
        config.scenes[0].zones[0].floor = [[-4, -3], [0, -3], [4, -3]];
      },
      path: 'scenes[0].zones[0].floor',
    },
    {
      label: 'non-finite spawn coordinate',
      mutate: config => { config.scenes[0].spawn = [0, null]; },
      path: 'scenes[0].spawn[1]',
    },
    {
      label: 'spawn outside every zone',
      mutate: config => { config.scenes[0].spawn = [99, 99]; },
      path: 'scenes[0].spawn',
    },
    {
      label: 'zero obstacle width',
      mutate: config => { config.scenes[0].zones[0].obstacles[0].width = 0; },
      path: 'scenes[0].zones[0].obstacles[0].width',
    },
    {
      label: 'negative furniture height',
      mutate: config => { config.scenes[0].zones[0].furniture[0].height = -1; },
      path: 'scenes[0].zones[0].furniture[0].height',
    },
    {
      label: 'zero-length wall segment',
      mutate: config => { config.scenes[0].zones[0].walls[0] = [[0, 0], [0, 0]]; },
      path: 'scenes[0].zones[0].walls[0]',
    },
    {
      label: 'non-positive label width',
      mutate: config => { config.scenes[0].zones[0].labels[0].width = -0.5; },
      path: 'scenes[0].zones[0].labels[0].width',
    },
    {
      label: 'non-positive interactable radius',
      mutate: config => { config.scenes[0].zones[0].interactables[0].radius = 0; },
      path: 'scenes[0].zones[0].interactables[0].radius',
    },
  ];

  for (const { label, mutate, path } of cases) {
    const config = minimal();
    mutate(config);
    assertInvalid(config, path, label);
  }
});

test('closed polygon rings no longer disable the spawn containment check', () => {
  const config = minimal();
  config.scenes[0].zones[0].floor = closeRing(config.scenes[0].zones[0].floor);
  config.scenes[0].spawn = [100, 100];
  // 回归：曾经因为闭合环产生零长度边，任意点都被判为「在多边形内」。
  assertInvalid(config, 'scenes[0].spawn', 'closed ring with spawn outside');

  const interior = minimal();
  interior.scenes[0].zones[0].floor = closeRing(interior.scenes[0].zones[0].floor);
  interior.scenes[0].spawn = [0, 0];
  assertValid(interior, 'closed ring with interior spawn');

  const edge = minimal();
  edge.scenes[0].zones[0].floor = closeRing(edge.scenes[0].zones[0].floor);
  edge.scenes[0].spawn = [-4, -3];
  assertValid(edge, 'closed ring with spawn on first/last vertex');
});

test('adjacent duplicate polygon vertices are rejected (explicit closure is allowed)', () => {
  const duplicate = minimal();
  duplicate.scenes[0].zones[0].floor = [[-4, -3], [-4, -3], [4, -3], [4, 3], [-4, 3]];
  duplicate.scenes[0].spawn = [0, 0];
  assertInvalid(duplicate, 'scenes[0].zones[0].floor[1]', 'adjacent duplicate vertex');

  const closed = minimal();
  closed.scenes[0].zones[0].floor = closeRing(closed.scenes[0].zones[0].floor);
  closed.scenes[0].spawn = [0, 0];
  assertValid(closed, 'explicit closing vertex is allowed');
});

test('seat and interactable ids are unique across all zones of a scene', () => {
  const duplicateSeat = complete();
  duplicateSeat.scenes[0].zones[1].seats[0].id = 'desk-0';
  assertInvalid(duplicateSeat, 'scenes[0].zones[1].seats[0].id', 'cross-zone seat id');

  const duplicateInteractable = complete();
  duplicateInteractable.scenes[0].zones[1].interactables = [
    structuredClone(duplicateInteractable.scenes[0].zones[0].interactables[0]),
  ];
  assertInvalid(
    duplicateInteractable,
    'scenes[0].zones[1].interactables[0].id',
    'cross-zone interactable id',
  );
});

test('zone ids may repeat in different scenes', () => {
  const config = complete();
  config.scenes[1].zones[0].id = 'office';
  assertValid(config, 'same zone id in two scenes');
});

test('spawn on a zone edge is accepted', () => {
  const config = minimal();
  config.scenes[0].spawn = [-4, -3];
  assertValid(config, 'spawn on edge');
});

test('complete example carries the fields S1b needs to externalize current scenes', () => {
  const config = loadExample('complete.json');
  assert.deepEqual(config.scenes.map(scene => scene.id), ['office', 'office-2f', 'rooftop']);

  for (const scene of config.scenes) {
    assert.ok(scene.floorLabel, `${scene.id}: floorLabel`);
    assert.ok(scene.mapTitle, `${scene.id}: mapTitle`);
    assert.ok(scene.destinations.length > 0, `${scene.id}: destinations`);
    assert.ok(scene.tour?.waypoints.length > 0, `${scene.id}: tour waypoints`);
    assert.ok(scene.camera.follow, `${scene.id}: camera.follow`);
    for (const zone of scene.zones) {
      assert.ok(Array.isArray(zone.areas), `${scene.id}/${zone.id}: areas`);
      assert.ok(Array.isArray(zone.mapFurniture), `${scene.id}/${zone.id}: mapFurniture`);
      assert.ok(['office', 'zones', 'roof', 'floor2'].includes(zone.build), `${scene.id}/${zone.id}: build`);
    }
  }

  const kinds = new Set(
    config.scenes.flatMap(scene => scene.zones.flatMap(zone => zone.furniture.map(item => item.kind))),
  );
  for (const kind of ['counter', 'fridge', 'table', 'bench', 'planter', 'umbrella', 'shelf']) {
    assert.ok(kinds.has(kind), `complete example should exercise furniture kind ${kind}`);
  }
  assert.ok(config.space.theme.materials.wood, 'theme materials placeholder');
  assert.ok(config.space.theme.brand.logoImage, 'brand logo placeholder');

  // fill: null 是合法写法：只作为状态栏定位区域，不在小地图上绘制色块。
  const entryArea = config.scenes[0].zones[0].areas.find(area => area.id === 'entry');
  assert.equal(entryArea.fill, null);
});

test('formatErrors includes every path and message', () => {
  const config = minimal();
  delete config.scenes[0].label;
  const result = validateSpace(config);
  const text = formatErrors(result.errors);
  assert.match(text, /scenes\[0\]\.label: missing required field/);
});