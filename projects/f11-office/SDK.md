# f11-office SDK（S2a）

把「页面加载即启动」的 `main.js` 拆成可嵌入的核心：宿主创建、监听、销毁。

```js
import { createSpace } from './src/sdk/createSpace.js';

const space = createSpace(container, { name: '访客' });

space.on('ready', state => console.log('场景就绪', state));
space.on('join', player => console.log('自己加入房间', player));
space.on('peers', ({ peers }) => console.log('同场景在线列表', peers));
space.on('interact', event => console.log('互动', event.objectId, event.event));
space.on('sceneChange', ({ sceneId }) => console.log('切换场景', sceneId));
space.on('status', ({ text }) => console.log('联机状态', text));
space.on('error', ({ code, message }) => console.warn(code, message));

console.log(space.getState()); // { sceneId, sceneLabel, self, peers, onlineCount, online, destroyed }
space.destroy();               // 释放 renderer / 监听器 / 网络 / 定时器；可重复调用
```

## 容器与页面

- `container` 必须是 DOM 元素。
- 独立页面直接把 `#office` 传进来，SDK 复用 `index.html` 里的静态覆盖层标记。
- 嵌入式宿主可以传一个空容器：SDK 会生成同样的 `#scene` / 场景按钮 / 小地图 /
  时间面板等标记（单实例；id 与原页面一致）。
- `main.js` 现在只负责表单校验与入口切换，行为与改前一致。

## API

| 成员 | 说明 |
| --- | --- |
| `createSpace(container, { name, debug })` | 创建实例并立即加载办公室场景。`debug` 默认跟随 Vite `import.meta.env.DEV`。 |
| `on(type, handler)` | 订阅事件，返回取消订阅函数。 |
| `off(type, handler)` | 取消订阅。 |
| `getState()` | `{ sceneId, sceneLabel, self, peers, onlineCount, online, destroyed }`。`self` 含 `name/sessionId/color/sceneId/x/z/heading/seatId`；`peers` 不含自己。 |
| `destroy()` | 停止动画循环、离开房间并清空重连定时器、移除全部 DOM / window 监听、`disposeScene` + `renderer.dispose()` + `forceContextLoss()`。第一次返回 `true`，之后返回 `false`。 |

## 事件

| 事件 | 触发时机 | 负载 |
| --- | --- | --- |
| `ready` | 首个场景构建完成（`createSpace` 返回后的微任务） | `getState()` 快照 |
| `join` | 自己加入联机房间 | `{ sessionId, name, number, color, sceneId, x, z, heading }` |
| `peers` | 同场景在线列表变化（不包含每帧位置更新） | `{ sceneId, peers: [{ id, name, number, color, sceneId, x, z, heading, seatId }] }` |
| `interact` | 一次互动生效；联机时等服务器广播回显 | `{ sceneId, objectId, event, state, sessionId, self }` |
| `sceneChange` | 场景真正切换完成 | `{ sceneId, label }` |
| `status` | 联机状态文案变化 | `{ text, online }` |
| `error` | WebGL 不可用或在线切换被服务端拒绝 | `{ code, message, reason? }` |

- `destroy()` 后不再派发任何事件；重复 `destroy()` 安全。
- 单机互动在本地派发一次；联机互动统一由服务端广播派发，避免发起者收到两条。

## 调试命名空间

DEV 构建只暴露一个 `window.__f11Debug` 对象（场景 / 灯光 / 测试入口都在这里），
`destroy()` 时移除；不再向 `window` 逐个挂 `__f11*`。

## 验证

```sh
npm test                   # 56 项纯逻辑测试
npm run test:leak          # 场景切换 5 次资源稳定（需本机 Chrome）
npm run test:sdk           # 同页 createSpace → destroy 10 次 + 事件/幂等检查
npm run test:sdk-events    # 联机 ready/join/peers/interact/sceneChange/status
```

## 本切片不做

- 配置外置（S1b）：场景数据仍走现有 `layout.js` / `office.js` / `roof.js` / `floor2.js`。
- iframe / postMessage（S2c）。
- `setTheme` / `teleport` 等宿主命令（S2b）。