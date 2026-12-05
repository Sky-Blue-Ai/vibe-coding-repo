import test from 'node:test';
import assert from 'node:assert/strict';
import { buildVersion, configHash } from '../src/layout.js';
import {
  checkClientVersion, VERSION_REASONS, versionRejectionMessage,
} from '../src/version.js';

// 服务端 join 闸门：缺失 / 不一致 / 一致三种情况都必须有确定结果。
// configHash 覆盖 JSON，buildVersion 覆盖代码；两者分别校验。

const server = { configHash: 'aaaaaaaaaaaaaaaa', buildVersion: '1.2.3' };

test('join without version fields is rejected as required', () => {
  assert.deepEqual(checkClientVersion({}, server), {
    ok: false,
    reason: VERSION_REASONS.configHashRequired,
    field: 'configHash',
    client: '',
    server: 'aaaaaaaaaaaaaaaa',
  });
  // 带了 hash 但旧客户端没有 buildVersion：仍然拒绝。
  assert.deepEqual(
    checkClientVersion({ configHash: server.configHash }, server),
    {
      ok: false,
      reason: VERSION_REASONS.buildVersionRequired,
      field: 'buildVersion',
      client: '',
      server: '1.2.3',
    },
  );
});

test('different configHash or buildVersion is rejected with a readable reason', () => {
  assert.equal(
    checkClientVersion({ configHash: 'bbbbbbbbbbbbbbbb', buildVersion: server.buildVersion }, server).reason,
    VERSION_REASONS.configMismatch,
  );
  assert.equal(
    checkClientVersion({ configHash: server.configHash, buildVersion: '0.9.0' }, server).reason,
    VERSION_REASONS.buildMismatch,
  );
  // 两者都不同时优先报配置数据不一致（坐标错位比代码差异更直接）。
  assert.equal(
    checkClientVersion({ configHash: 'bbbbbbbbbbbbbbbb', buildVersion: '0.9.0' }, server).reason,
    VERSION_REASONS.configMismatch,
  );
});

test('matching versions pass; a server without a version value does not demand it', () => {
  assert.deepEqual(
    checkClientVersion({ configHash: server.configHash, buildVersion: server.buildVersion }, server),
    { ok: true },
  );
  // 兼容性：服务端没有某个值时，不要求客户端凭空提供。
  assert.deepEqual(checkClientVersion({}, {}), { ok: true });
  assert.deepEqual(checkClientVersion({ configHash: 'x' }, {}), { ok: true });
  assert.deepEqual(checkClientVersion({ buildVersion: '1.0.0' }, { buildVersion: '1.0.0' }), { ok: true });
});

test('current deployment exposes non-empty configHash and buildVersion', () => {
  assert.match(configHash, /^[0-9a-f]{16}$/);
  assert.equal(typeof buildVersion, 'string');
  assert.ok(buildVersion.length > 0);
  assert.deepEqual(
    checkClientVersion({ configHash, buildVersion }, { configHash, buildVersion }),
    { ok: true },
  );
  assert.equal(
    versionRejectionMessage(VERSION_REASONS.configMismatch, 'client', 'server'),
    'config-mismatch:client=client:server=server',
  );
});