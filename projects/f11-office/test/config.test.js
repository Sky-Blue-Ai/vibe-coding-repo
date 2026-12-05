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

function assertInvalid(config, expectedPaths, label) {
  const result = validateSpace(config);
  assert.equal(result.ok, false, `${label}: config should be invalid`);
  const paths = errorPaths(result);
  for (const expected of [].concat(expectedPaths)) {
    assert.ok(
      paths.includes(expected),
      `${label}: expected an error at ${expected}, got [${paths.join(', ')}]`,
    );
  }
  for (const error of result.errors) {
    assert.equal(typeof error.path, 'string', `${label}: every error needs a string path`);
    assert.ok(error.path.length > 0, `${label}: error path must not be empty`);
    assert.equal(typeof error.message, 'string', `${label}: every error needs a message`);
    assert.ok(error.message.length > 0, `${label}: error message must not be empty`);
  }
  return result;
}

test('v1 examples are valid and report no errors', () => {
  assert.equal(SUPPORTED_SCHEMA_VERSION, 1);

  for (const example of ['minimal.json', 'complete.json']) {
    const result = validateSpace(loadExample(example));
    assert.deepEqual(result, { ok: true, errors: [] }, `${example} should be valid`);
  }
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
      label: 'missing scene label',
      mutate: config => { delete config.scenes[0].label; },
      path: 'scenes[0].label',
    },
    {
      label: 'unknown scene field',
      mutate: config => { config.scenes[0].floorLabel = '1F'; },
      path: 'scenes[0].floorLabel',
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
      mutate: config => { config.scenes[0].zones[0].furniture[0].kind = 'shelf'; },
      path: 'scenes[0].zones[0].furniture[0].kind',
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
      label: 'missing destination label',
      mutate: config => { delete config.scenes[0].zones[0].destination.label; },
      path: 'scenes[0].zones[0].destination.label',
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
      label: 'duplicate zone id in one scene',
      mutate: config => { config.scenes[0].zones.push(structuredClone(config.scenes[0].zones[0])); },
      path: 'scenes[0].zones[1].id',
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

test('seat and interactable ids are unique across all zones of a scene', () => {
  const duplicateSeat = complete();
  duplicateSeat.scenes[0].zones[1].seats[0].id = 'desk-chair-0';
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
  config.scenes[1].zones[0].id = 'main';
  assert.deepEqual(validateSpace(config), { ok: true, errors: [] });
});

test('spawn on a zone edge is accepted', () => {
  const config = minimal();
  config.scenes[0].spawn = [-4, -3];
  assert.deepEqual(validateSpace(config), { ok: true, errors: [] });
});

test('formatErrors includes every path and message', () => {
  const config = minimal();
  delete config.scenes[0].label;
  const result = validateSpace(config);
  const text = formatErrors(result.errors);
  assert.match(text, /scenes\[0\]\.label: missing required field/);
});