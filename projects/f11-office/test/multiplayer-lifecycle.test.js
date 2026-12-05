import test from 'node:test';
import assert from 'node:assert/strict';
import { buildVersion, configHash } from '../src/layout.js';
import { connectOffice } from '../src/multiplayer.js';

// 版本不一致后 destroy 的生命周期：room 监听必须全部移除、只 leave 一次。
// 用假 Client 驱动 join / 初始 state，不依赖网络与浏览器。
// window 只在 connectOffice() 调用时读取，这里按需注入。

function fakeRoom(state) {
  const listeners = [];
  const room = {
    sessionId: 'test-session',
    state,
    leaveCalls: 0,
    onStateChange(handler) { listeners.push(['state', handler]); },
    onMessage(type, handler) { listeners.push([type, handler]); },
    onLeave(handler) { listeners.push(['leave', handler]); },
    removeAllListeners() { listeners.length = 0; },
    leave() { room.leaveCalls += 1; return Promise.resolve(); },
    listenerCount: () => listeners.length,
  };
  return room;
}

function stateWith(overrides = {}) {
  return {
    configHash,
    buildVersion,
    players: new Map(),
    sceneStates: new Map(),
    ...overrides,
  };
}

async function flush() {
  await new Promise(resolve => setTimeout(resolve, 0));
}

function withBrowserWindow() {
  const previous = globalThis.window;
  globalThis.window = {
    F11_OFFICE_SERVER: 'ws://test.invalid',
    location: { origin: 'http://localhost' },
  };
  return () => {
    if (previous === undefined) delete globalThis.window;
    else globalThis.window = previous;
  };
}

test('config mismatch cleans up room listeners and stop() still performs first cleanup', async () => {
  const restore = withBrowserWindow();
  try {
    const room = fakeRoom(stateWith({ configHash: 'ffffffffffffffff' }));
    const statuses = [];
    const network = connectOffice('探针', {
      createClient: () => ({
        join: async () => room,
      }),
      onStatus: text => statuses.push(text),
      onJoin() {}, onPeers() {}, onSeatResult() {}, onInteract() {},
      onInteractState() {}, onInteractResult() {}, onSceneChange() {}, onSceneError() {},
    });
    await flush();

    // join 成功 → 注册 6 个监听 → 初始 state 校验失败 → 同一条清理路径。
    assert.equal(room.listenerCount(), 0, 'mismatch 后 room listeners 必须为 0');
    assert.equal(room.leaveCalls, 1, 'mismatch 清理必须主动 leave');
    assert.ok(statuses.some(text => text.includes('客户端/服务端版本不一致')), 'status 必须可读');

    // stopped 已由 mismatch 置位，但 disposal 尚未执行：第一次 stop() 仍须清理并返回 true。
    assert.equal(network.stop(), true, 'mismatch 后第一次 stop() 不能直接返回 false');
    assert.equal(room.listenerCount(), 0);
    assert.equal(room.leaveCalls, 1, '没有重复 leave');
    assert.equal(network.stop(), false, 'stop() 幂等');
    assert.equal(network.online, false);
  } finally {
    restore();
  }
});

test('build mismatch uses the same cleanup path', async () => {
  const restore = withBrowserWindow();
  try {
    const room = fakeRoom(stateWith({ buildVersion: '0.0.0-other' }));
    const statuses = [];
    const network = connectOffice('探针', {
      createClient: () => ({ join: async () => room }),
      onStatus: text => statuses.push(text),
      onJoin() {}, onPeers() {}, onSeatResult() {}, onInteract() {},
      onInteractState() {}, onInteractResult() {}, onSceneChange() {}, onSceneError() {},
    });
    await flush();

    assert.equal(room.listenerCount(), 0);
    assert.equal(room.leaveCalls, 1);
    assert.ok(statuses.some(text => text.includes('客户端/服务端版本不一致')));
    assert.equal(network.stop(), true);
  } finally {
    restore();
  }
});

test('a matching room stays connected until stop() cleans it exactly once', async () => {
  const restore = withBrowserWindow();
  try {
    const room = fakeRoom(stateWith());
    const network = connectOffice('探针', {
      createClient: () => ({ join: async () => room }),
      onStatus() {},
      onJoin() {}, onPeers() {}, onSeatResult() {}, onInteract() {},
      onInteractState() {}, onInteractResult() {}, onSceneChange() {}, onSceneError() {},
    });
    await flush();

    assert.ok(room.listenerCount() > 0, '匹配的连接应保留监听');
    assert.equal(network.stop(), true);
    assert.equal(room.listenerCount(), 0);
    assert.equal(room.leaveCalls, 1);
    assert.equal(network.stop(), false);
  } finally {
    restore();
  }
});

test('join snapshot forwards the generalized per-object state table', async () => {
  const restore = withBrowserWindow();
  try {
    const room = fakeRoom(stateWith({
      players: new Map([['test-session', {
        number: 1, name: '探针', sceneId: 'office', x: 0, z: 0, heading: 0, seatId: '',
      }]]),
      sceneStates: new Map([[
        'office',
        { objects: new Map([['lights', false], ['screen', true]]) },
      ]]),
    }));
    const received = [];
    const network = connectOffice('探针', {
      createClient: () => ({ join: async () => room }),
      onStatus() {},
      onJoin() {}, onPeers() {}, onSeatResult() {}, onInteract() {}, onInteractResult() {},
      // 状态表按 objectId 原样下发；客户端只读自己所在场景。
      onInteractState: (state, sceneId) => received.push([sceneId, state]),
      onSceneChange() {}, onSceneError() {},
    });
    await flush();

    assert.deepEqual(received, [['office', { lights: false, screen: true }]]);
    assert.equal(network.stop(), true);
  } finally {
    restore();
  }
});

test('join rejected for missing version stops retries and cleanup is still callable', async () => {
  const restore = withBrowserWindow();
  try {
    const statuses = [];
    const network = connectOffice('探针', {
      createClient: () => ({
        join: async () => { throw new Error('config-hash-required:client=:server=abc'); },
      }),
      onStatus: text => statuses.push(text),
      onJoin() {}, onPeers() {}, onSeatResult() {}, onInteract() {},
      onInteractState() {}, onInteractResult() {}, onSceneChange() {}, onSceneError() {},
    });
    await flush();

    assert.ok(statuses.some(text => text.includes('客户端版本过旧')));
    // join 从未返回 room：stop() 仍可安全调用，且不会安排重试。
    assert.equal(network.stop(), true);
    assert.equal(network.stop(), false);
  } finally {
    restore();
  }
});