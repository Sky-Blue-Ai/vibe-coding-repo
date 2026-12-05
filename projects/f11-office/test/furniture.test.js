import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import {
  FURNITURE_KINDS, FURNITURE_REGISTRY, buildFurnitureItem, buildZoneFurniture, furnitureShared,
  standard, textLines,
} from '../src/builders/furniture.js';
import { FURNITURE_KINDS as SCHEMA_FURNITURE_KINDS, validateSpace } from '../src/config/validator.js';
import { buildZones } from '../src/zones.js';

const here = dirname(fileURLToPath(import.meta.url));

function galleryConfig() {
  return JSON.parse(readFileSync(join(here, '..', 'config', 'examples', 'furniture-gallery.json'), 'utf8'));
}

function galleryZone() {
  return galleryConfig().scenes[0].zones[0];
}

test('furniture registry covers every kind accepted by schema v1', () => {
  assert.deepEqual(
    [...FURNITURE_KINDS].sort(),
    [...SCHEMA_FURNITURE_KINDS].sort(),
    'registry and validator kind whitelists must stay in sync',
  );
  for (const kind of FURNITURE_KINDS) {
    assert.equal(typeof FURNITURE_REGISTRY[kind], 'function', `${kind} needs a builder`);
  }
});

test('every registered kind builds without DOM access', () => {
  for (const kind of FURNITURE_KINDS) {
    const parent = new THREE.Group();
    buildFurnitureItem(parent, { id: `zone-${kind}` }, {
      kind, x: 0, z: 0, width: 1, depth: .6, height: 1,
    }, 0);
    assert.ok(parent.children.length > 0, `${kind} should add at least one object`);
  }
});

test('unknown furniture kind fails at build time with zone id and index', () => {
  const zone = { id: 'showroom', furniture: [] };
  assert.throws(
    () => buildFurnitureItem(new THREE.Group(), zone, { kind: 'hologram', x: 0, z: 0, width: 1, depth: 1 }, 0),
    /zone showroom furniture\[0\]: 未知家具 kind "hologram"/,
  );
  assert.doesNotThrow(() => buildZoneFurniture(new THREE.Group(), {
    id: 'showroom', furniture: [{ kind: 'counter', x: 0, z: 0, width: 1, depth: .5 }],
  }));
});

test('schema startup validation names the zone and furniture index for unknown kinds', () => {
  const config = galleryConfig();
  config.scenes[0].zones[0].furniture[0].kind = 'hologram';
  const result = validateSpace(config);
  assert.equal(result.ok, false);
  const item = result.errors.find(error => error.path.endsWith('.furniture[0].kind'));
  assert.ok(item, 'unknown kind should be reported at its furniture path');
  assert.match(item.message, /hologram/);
  assert.match(item.message, /zone "gallery"/);
});

test('gallery example is pure JSON and exercises 6+ furniture kinds in one zone', () => {
  const config = galleryConfig();
  assert.deepEqual(validateSpace(config), { ok: true, errors: [] });
  const zone = config.scenes[0].zones[0];
  assert.equal(zone.build, 'zones');
  const kinds = new Set(zone.furniture.map(item => item.kind));
  assert.ok(kinds.size >= 6, `expected 6+ kinds, got ${[...kinds].join(', ')}`);
  for (const kind of ['counter', 'fridge', 'bench', 'planter', 'table', 'chair', 'booth', 'poster', 'kiosk', 'rug']) {
    assert.ok(kinds.has(kind), `gallery should include ${kind}`);
  }
});

test('material cache keys include every rendering option', () => {
  const base = { roughness: .3, metalness: .1 };
  assert.equal(standard('#123456', base), standard('#123456', { ...base }), 'same params reuse one material');
  for (const [key, first, second] of [
    ['emissiveIntensity', .1, .8],
    ['transparent', true, false],
    ['opacity', .4, .9],
    ['side', THREE.DoubleSide, THREE.FrontSide],
    ['flatShading', true, false],
  ]) {
    assert.notEqual(
      standard('#123456', { ...base, [key]: first }),
      standard('#123456', { ...base, [key]: second }),
      `same color with different ${key} must not reuse a material`,
    );
  }
});

test('text lines truncate by grapheme without splitting emoji', () => {
  assert.deepEqual(textLines('abcdefghijklmnop'), ['abcdefghijkl', 'mnop']);
  const family = '👨‍👩‍👧‍👦';
  const lines = textLines(family.repeat(60));
  assert.equal(lines.length, 2, 'at most two lines');
  assert.equal(lines.join(''), family.repeat(24), '24 whole grapheme clusters, no broken emoji');
});

test('buildZones consumes the gallery zone from JSON and merges static meshes', () => {
  const zone = galleryZone();
  const raw = new THREE.Group();
  buildZoneFurniture(raw, zone);
  let rawMeshes = 0;
  raw.traverse(object => { if (object.isMesh) rawMeshes += 1; });

  const scene = new THREE.Scene();
  const layer = buildZones(scene, [zone]);
  let mergedMeshes = 0;
  layer.furniture.traverse(object => { if (object.isMesh) mergedMeshes += 1; });

  assert.ok(rawMeshes > mergedMeshes, `merge should reduce ${rawMeshes} meshes`);
  assert.ok(mergedMeshes < rawMeshes, 'merged furniture keeps draw calls below the raw mesh count');
  assert.ok(furnitureShared.geometries.size > 0);
  assert.ok(furnitureShared.materials.size > 0);
});