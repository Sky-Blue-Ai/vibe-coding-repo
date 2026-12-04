import test from 'node:test';
import assert from 'node:assert/strict';
import { localInputBlocked, sceneSwitchIntent } from '../src/sceneTransition.js';

// 在线切换场景的 loading 窗口内，本地输入必须整体冻结：
// 否则会先改本地状态，再被服务端快照校正（点灯闪烁、旧场景移动后跳回）。

test('local input is blocked only while a scene switch is in flight', () => {
  assert.equal(localInputBlocked({ switching: true }), true);
  assert.equal(localInputBlocked({ switching: false }), false);
  // 缺省参数按「未切换」处理，避免调用方漏传时误禁用整个场景。
  assert.equal(localInputBlocked(), false);
  assert.equal(localInputBlocked({}), false);
});

test('scene button intent ignores repeats and picks local vs online path', () => {
  assert.equal(sceneSwitchIntent({
    online: true, currentSceneId: 'office', targetSceneId: 'rooftop', switching: true,
  }), 'busy');
  assert.equal(sceneSwitchIntent({
    online: true, currentSceneId: 'office', targetSceneId: 'office', switching: false,
  }), 'none');
  assert.equal(sceneSwitchIntent({
    online: false, currentSceneId: 'office', targetSceneId: 'rooftop', switching: false,
  }), 'local');
  assert.equal(sceneSwitchIntent({
    online: true, currentSceneId: 'office', targetSceneId: 'rooftop', switching: false,
  }), 'online');
  // 非法目标（场景按钮有 whitelist，但纯函数也要稳）。
  assert.equal(sceneSwitchIntent({
    online: true, currentSceneId: 'office', targetSceneId: '', switching: false,
  }), 'none');
});