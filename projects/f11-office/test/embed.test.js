import test from 'node:test';
import assert from 'node:assert/strict';
import {
  COMMAND_METHODS, MAX_MESSAGE_ID_LENGTH, MESSAGE_TYPES, PROTOCOL_VERSION,
  checkInitVersion, createIdempotencyCache, createOriginPolicy, normalizeCommand,
  normalizeMessageId, normalizeOrigin, parseEmbedParams, parseOriginList,
  parseParentMessage, protocolMismatch, sanitizeEventPayload, serializeCommandError,
} from '../src/sdk/embedProtocol.js';

const SCENE_IDS = ['office', 'office-2f', 'rooftop'];
const PARAM_BASE = {
  sceneIds: SCENE_IDS,
  defaultScene: 'office',
  spaceIds: ['f11-office'],
  defaultSpace: 'f11-office',
};

test('protocol constants match the documented wire format', () => {
  assert.equal(PROTOCOL_VERSION, 1);
  assert.deepEqual(MESSAGE_TYPES, {
    init: 'f11:init',
    command: 'f11:command',
    ready: 'f11:ready',
    event: 'f11:event',
    response: 'f11:response',
  });
  assert.deepEqual(COMMAND_METHODS, [
    'setName', 'switchScene', 'setTheme', 'teleport', 'getState', 'destroy',
  ]);
});

test('normalizeOrigin keeps only http(s) origins and normalizes case/paths', () => {
  assert.equal(normalizeOrigin('https://Example.com/path?q=1'), 'https://example.com');
  assert.equal(normalizeOrigin('http://localhost:5173/'), 'http://localhost:5173');
  assert.equal(normalizeOrigin('  https://a.example  '), 'https://a.example');
  // 通配 / 不透明 origin / 非 http(s) 一律拒绝。
  for (const value of ['', '*', 'null', 'ftp://a.example', 'javascript:alert(1)', 'a.example', null, 42]) {
    assert.equal(normalizeOrigin(value), '', `should reject ${String(value)}`);
  }
});

test('parseOriginList accepts comma/space separated lists, dedupes and caps', () => {
  assert.deepEqual(
    parseOriginList('https://a.example, https://b.example https://a.example'),
    ['https://a.example', 'https://b.example'],
  );
  assert.deepEqual(
    parseOriginList(['https://a.example,https://b.example', 'https://c.example/path']),
    ['https://a.example', 'https://b.example', 'https://c.example'],
  );
  assert.deepEqual(parseOriginList('*,null,bad'), []);
  assert.deepEqual(parseOriginList('https://a.example https://b.example', { limit: 1 }), ['https://a.example']);
});

test('createOriginPolicy always allows same-origin and honors the lock list', () => {
  const policy = createOriginPolicy({
    selfOrigin: 'https://app.example',
    allow: ['https://host.example/path'],
  });
  assert.equal(policy.locked, false);
  assert.deepEqual(policy.origins, ['https://app.example', 'https://host.example']);
  assert.equal(policy.allows('https://app.example'), true);
  assert.equal(policy.allows('https://host.example'), true);
  assert.equal(policy.allows('https://evil.example'), false);

  // 部署方的 lock 是权威列表：URL 的 allow 不能再扩大。
  const locked = createOriginPolicy({
    selfOrigin: 'https://app.example',
    allow: ['https://attacker.example'],
    lock: ['https://partner.example'],
  });
  assert.equal(locked.locked, true);
  assert.deepEqual(locked.origins, ['https://app.example', 'https://partner.example']);
  assert.equal(locked.allows('https://attacker.example'), false);
  assert.equal(locked.allows('https://partner.example'), true);
});

test('parseEmbedParams defaults to the registered space/scene', () => {
  const params = parseEmbedParams('', PARAM_BASE);
  assert.equal(params.space, 'f11-office');
  assert.equal(params.requestedSpace, '');
  assert.equal(params.spaceSupported, true);
  assert.equal(params.scene, 'office');
  assert.equal(params.requestedScene, '');
  assert.equal(params.sceneSupported, true);
  assert.deepEqual(params.allowedOrigins, []);
  assert.deepEqual(params.warnings, []);
  assert.equal(params.embed, false);
  assert.equal(params.test, false);
});

test('parseEmbedParams resolves the office alias and valid scenes', () => {
  const params = parseEmbedParams('?space=office&scene=rooftop', PARAM_BASE);
  assert.equal(params.space, 'f11-office');
  assert.equal(params.requestedSpace, 'office');
  assert.equal(params.spaceSupported, true);
  assert.equal(params.scene, 'rooftop');
  assert.equal(params.sceneSupported, true);
  assert.deepEqual(params.warnings, []);
});

test('parseEmbedParams falls back with readable warnings for unknown values', () => {
  const params = parseEmbedParams('?space=lobby&scene=attic', PARAM_BASE);
  assert.equal(params.space, 'f11-office');
  assert.equal(params.spaceSupported, false);
  assert.equal(params.scene, 'office');
  assert.equal(params.sceneSupported, false);
  assert.deepEqual(params.warnings.map(warning => warning.code), ['unknown-space', 'bad-scene']);
  assert.match(params.warnings[0].message, /lobby/);
  assert.match(params.warnings[1].message, /attic/);
});

test('parseEmbedParams collects both origin parameter spellings and ignores wildcards', () => {
  const params = parseEmbedParams(
    '?origin=https%3A%2F%2Fa.example%2Fpath&allowedOrigins=https%3A%2F%2Fb.example+https%3A%2F%2F*&embed=1&test=1',
    PARAM_BASE,
  );
  assert.deepEqual(params.allowedOrigins, ['https://a.example', 'https://b.example']);
  assert.equal(params.embed, true);
  assert.equal(params.test, true);
});

test('parseParentMessage only recognizes object-shaped init/command messages', () => {
  assert.deepEqual(parseParentMessage(null), { kind: 'ignore' });
  assert.deepEqual(parseParentMessage('f11:init'), { kind: 'ignore' });
  assert.deepEqual(parseParentMessage([{ type: 'f11:init' }]), { kind: 'ignore' });
  assert.deepEqual(parseParentMessage({ type: 'f11:ready' }), { kind: 'ignore' });
  assert.equal(parseParentMessage({ type: 'f11:init' }).kind, 'init');
  assert.equal(parseParentMessage({ type: 'f11:command' }).kind, 'command');
});

test('protocolMismatch is optional but strict when protocol is present', () => {
  assert.equal(protocolMismatch({}), null);
  assert.equal(protocolMismatch({ protocol: PROTOCOL_VERSION }), null);
  assert.equal(protocolMismatch({ protocol: 2 }).code, 'protocol-mismatch');
  assert.equal(protocolMismatch({ protocol: '1' }).code, 'protocol-mismatch');
  assert.equal(protocolMismatch(null), null);
});

test('checkInitVersion rejects stale build/config values echoed by the host', () => {
  assert.equal(checkInitVersion({}, { buildVersion: '1.2.0', configHash: 'abc' }), null);
  assert.equal(
    checkInitVersion({ buildVersion: '1.2.0', configHash: 'abc' }, { buildVersion: '1.2.0', configHash: 'abc' }),
    null,
  );
  assert.equal(
    checkInitVersion({ protocol: 2 }, { buildVersion: '1.2.0', configHash: 'abc' }).code,
    'protocol-mismatch',
  );
  const version = checkInitVersion(
    { buildVersion: '1.1.0' },
    { buildVersion: '1.2.0', configHash: 'abc' },
  );
  assert.equal(version.code, 'version-mismatch');
  assert.equal(version.expected, '1.2.0');
  assert.equal(version.received, '1.1.0');
  assert.equal(
    checkInitVersion({ configHash: 'def' }, { buildVersion: '1.2.0', configHash: 'abc' }).code,
    'config-mismatch',
  );
});

test('normalizeMessageId accepts finite numbers and bounded strings', () => {
  for (const id of [0, -1, 12.5, 'demo-1']) {
    assert.equal(normalizeMessageId(id).ok, true, `should accept ${String(id)}`);
  }
  for (const id of [NaN, Infinity, -Infinity, '', '   ', null, undefined, {}, [], 'x'.repeat(MAX_MESSAGE_ID_LENGTH + 1)]) {
    assert.equal(normalizeMessageId(id).ok, false, `should reject ${String(id)}`);
  }
  assert.equal(normalizeMessageId('x'.repeat(MAX_MESSAGE_ID_LENGTH)).ok, true);
  // 数字 1 与字符串 "1" 是不同的幂等 key。
  assert.notEqual(normalizeMessageId(1).key, normalizeMessageId('1').key);
});

test('normalizeCommand accepts every documented method and argument shape', () => {
  const setName = normalizeCommand({ id: 'a', method: 'setName', args: { name: '访客' } });
  assert.equal(setName.ok, true);
  assert.deepEqual(setName.args, { name: '访客' });
  assert.equal(normalizeCommand({ id: 'a', method: 'setName', args: '访客' }).ok, true);

  assert.deepEqual(
    normalizeCommand({ id: 'b', method: 'switchScene', args: { sceneId: 'rooftop' } }).args,
    { sceneId: 'rooftop' },
  );
  assert.deepEqual(
    normalizeCommand({ id: 'c', method: 'switchScene', args: 'rooftop' }).args,
    { sceneId: 'rooftop' },
  );
  assert.deepEqual(
    normalizeCommand({ id: 'd', method: 'setTheme', args: { palette: { accent: '#ff0066' } } }).args,
    { palette: { accent: '#ff0066' } },
  );
  const teleport = normalizeCommand({
    id: 'e', method: 'teleport', args: { sceneId: 'office', x: 1, z: 2, extra: 'drop' },
  });
  assert.equal(teleport.ok, true);
  assert.deepEqual(teleport.args, { sceneId: 'office', x: 1, z: 2 });
  assert.equal(normalizeCommand({ id: 'f', method: 'getState' }).ok, true);
  assert.equal(normalizeCommand({ id: 'g', method: 'destroy' }).ok, true);
});

test('normalizeCommand returns readable codes for malformed commands', () => {
  const missingId = normalizeCommand({ method: 'getState' });
  assert.equal(missingId.ok, false);
  assert.equal(missingId.replyable, false);
  assert.equal(missingId.error.code, 'bad-id');

  const unknown = normalizeCommand({ id: 'x', method: 'setPosition' });
  assert.equal(unknown.ok, false);
  assert.equal(unknown.replyable, true);
  assert.equal(unknown.error.code, 'unknown-method');

  assert.equal(normalizeCommand({ id: 'x', method: 'setName', args: {} }).error.code, 'bad-args');
  assert.equal(normalizeCommand({ id: 'x', method: 'setName', args: { name: 3 } }).error.code, 'bad-args');
  assert.equal(normalizeCommand({ id: 'x', method: 'switchScene', args: { sceneId: '' } }).error.code, 'bad-args');
  assert.equal(normalizeCommand({ id: 'x', method: 'setTheme', args: [] }).error.code, 'bad-args');
  assert.equal(normalizeCommand({ id: 'x', method: 'teleport', args: { x: 1 } }).error.code, 'bad-args');
  assert.equal(normalizeCommand({ id: 'x', method: 'teleport', args: { x: '1', z: 2 } }).error.code, 'bad-args');
  assert.equal(normalizeCommand({ id: 'x', method: 'teleport', args: { x: 1, z: 2, sceneId: 3 } }).error.code, 'bad-args');
});

test('idempotency cache evicts the oldest response and refreshes reused keys', () => {
  const cache = createIdempotencyCache(2);
  cache.set('a', { id: 'a' });
  cache.set('b', { id: 'b' });
  assert.equal(cache.has('a'), true);
  assert.equal(cache.get('b').id, 'b');
  // 访问不改变淘汰顺序（Map 的插入顺序），重新 set 才刷新。
  cache.set('a', { id: 'a2' });
  cache.set('c', { id: 'c' });
  assert.equal(cache.has('b'), false);
  assert.equal(cache.get('a').id, 'a2');
  assert.equal(cache.get('c').id, 'c');
  assert.equal(cache.size, 2);
  cache.clear();
  assert.equal(cache.size, 0);
});

test('serializeCommandError preserves SDK error codes and falls back', () => {
  const error = new Error('名字不能为空');
  error.code = 'invalid-name';
  assert.deepEqual(serializeCommandError(error), { code: 'invalid-name', message: '名字不能为空' });
  assert.deepEqual(
    serializeCommandError(new TypeError('bad theme')),
    { code: 'command-failed', message: 'bad theme' },
  );
  assert.deepEqual(
    serializeCommandError(null),
    { code: 'command-failed', message: 'command-failed' },
  );
});

test('sanitizeEventPayload strips non-cloneable error causes but keeps other events', () => {
  const payload = { code: 'webgl-unavailable', message: '3D 视图不可用', cause: new Error('boom') };
  assert.deepEqual(sanitizeEventPayload('error', payload), {
    code: 'webgl-unavailable',
    message: '3D 视图不可用',
  });
  assert.deepEqual(
    sanitizeEventPayload('error', { code: 'x', message: 'y', reason: 'z', source: 'init' }),
    { code: 'x', message: 'y', reason: 'z', source: 'init' },
  );
  assert.deepEqual(sanitizeEventPayload('error', null), { code: 'error', message: '未知错误' });
  const peers = { sceneId: 'office', peers: [] };
  assert.equal(sanitizeEventPayload('peers', peers), peers);
});