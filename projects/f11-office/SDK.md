# f11-office SDK（S2a / S2b / S2c）

把「页面加载即启动」的 `main.js` 拆成可嵌入的核心：宿主创建、监听、销毁，
并通过宿主命令控制空间（改名 / 切场景 / 传送）。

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

console.log(space.getState()); // { sceneId, sceneLabel, self, peerCount, onlineCount, online, destroyed }

// S2b 宿主命令：成功 resolve，失败 reject 带可读 code 的 Error。
await space.setName('新名字');
await space.switchScene('rooftop');
await space.teleport({ sceneId: 'rooftop', x: 2.8, z: 2.7 })
  .catch(error => console.warn(error.code, error.message)); // 联机默认 not-authorized

space.destroy();               // 释放 renderer / 监听器 / 网络 / 定时器 / SDK 插入的 DOM；可重复调用
```

## 容器与页面

- `container` 必须是 DOM 元素。
- 独立页面直接把 `#office` 传进来，SDK 复用 `index.html` 里的静态覆盖层标记。
- 嵌入式宿主可以传一个空容器：SDK 会生成同样的 `#scene` / 场景按钮 / 小地图 /
  时间面板等标记（单实例；id 与原页面一致）。
- `destroy()` 只移除 SDK 自己插入的节点和 `viewport` class；宿主容器里原有的
  静态标记（例如独立页面 `index.html` 的覆盖层）不会被删除。
- `main.js` 现在只负责表单校验与入口切换，行为与改前一致。

## API

| 成员 | 说明 |
| --- | --- |
| `createSpace(container, { name, debug, theme })` | 创建实例并立即加载办公室场景。`debug` 默认跟随 Vite `import.meta.env.DEV`。`theme` 是可选的部分 token（`brand` / `palette`），会覆盖配置里的 `space.theme`。 |
| `on(type, handler)` | 订阅事件，返回取消订阅函数。 |
| `off(type, handler)` | 取消订阅。 |
| `getState()` | `{ sceneId, sceneLabel, self, peerCount, onlineCount, online, destroyed }`。`self` 含 `name/sessionId/color/sceneId/x/z/heading/seatId`；`peerCount` 是不含自己的同场景人数（数字），`onlineCount` 是含自己的在线总数。不要与 `peers` 事件的列表负载混淆。 |
| `setTheme(patch)` | 运行期局部更新主题 token（例如 `{ palette: { accent: '#ff0066' } }`）。CSS 变量、品牌徽标与关键 3D 材质（LED / 展位灯带 / kiosk 屏 / 角色光环 / 寻路指示）下一帧生效，不重建场景、不刷新页面。返回更新后的完整 token。 |
| `getTheme()` | 返回当前品牌与 palette token 的副本，可留给下次 `setTheme` 作为基线。 |
| `destroy()` | 停止动画循环、离开房间并清空重连定时器、移除全部 DOM / window 监听、移除 SDK 插入的覆盖层节点、`disposeScene` + `renderer.dispose()` + `forceContextLoss()`，并断开闭包对场景图的引用。第一次返回 `true`，之后返回 `false`。 |
| `setName(name)` | 改名并返回 `Promise<string>`（resolve 清洗后的名字）。联机时等服务端 `name-changed` ack；单机立即更新名字牌。同名房间其他人通过 schema 在 500ms 内看到新名字。 |
| `switchScene(sceneId)` | 切换场景并返回 `Promise<{ sceneId, label }>`。复用现有 `switch-scene` 协议；成功的 Promise 在 `sceneChange` 事件应用后 resolve，失败只会 settle 一次。 |
| `teleport({ sceneId, x, z })` | 传送并返回 `Promise<{ sceneId, x, z }>`。单机直接生效但必须可走；联机默认 `not-authorized`，仅服务端以 `ALLOW_TELEPORT=1` 启动时可用，坐标仍由服务端校验。 |

## 事件

| 事件 | 触发时机 | 负载 |
| --- | --- | --- |
| `ready` | 首个场景构建完成（`createSpace` 返回后的微任务） | `getState()` 快照 |
| `join` | 自己加入联机房间 | `{ sessionId, name, number, color, sceneId, x, z, heading }` |
| `peers` | 同场景在线列表变化：成员加入 / 离开、座位坐下 / 站起（不包含每帧位置更新） | `{ sceneId, peers: [{ id, name, number, color, sceneId, x, z, heading, seatId }] }` |
| `interact` | 一次互动生效；联机时等服务器广播回显 | `{ sceneId, objectId, event, action, state, sessionId, self }`；`state` 是该场景的状态表 `{ [objectId]: boolean }`（例如 `{ lights: false, screen: true }`） |
| `sceneChange` | 场景真正切换完成（联机 ack 的出生点 / 座位已应用） | `{ sceneId, label }` |
| `status` | 联机状态文案变化 | `{ text, online }` |
| `error` | WebGL 不可用或在线切换被服务端拒绝 | `{ code, message, reason? }` |

- `destroy()` 后不再派发任何事件；重复 `destroy()` 安全。
- 单机互动在本地派发一次；联机互动统一由服务端广播派发，避免发起者收到两条。
- `interact` 的 `event` 与 `action` 都是实际动作值：有持久状态的物件（灯 / 投影幕）
  为 `toggle`，一次性物件（咖啡机 / 饮水机）为 `start`。线上的传输类型（`start` / 缺省）
  不会作为动作暴露给宿主。
- `interact.state` 按配置物件 id 泛化，不再固定为 `lightsOn` / `screenLowered`。
  办公室是 `{ lights, screen }`，2F 是 `{ lights }`，天台为空表；新增展位只要在
  场景 JSON 声明 `kind: "state"` 与可选 `initial`，无需改协议或 schema。
- 状态物件的视觉动画由 `src/interactView.js` 的 `stateVisuals` 统一注册：新增 state
  物件若要播放动画，只在这里按 objectId 添加 setter（签名
  `(value, { lighting, features, immediate })`）。**这是唯一注册点**；未注册的物件仍然
  会保存 / 同步状态，只是没有额外视觉，也不会抛错。
- `peers` 只在同场景成员、座位或名字变化时派发；15Hz 的位置 / 朝向同步不会触发。
- `sceneChange` 在场景重建且服务端 ack 的出生点 / 座位重置完成后派发；宿主在回调里
  调用 `getState()` 得到的就是最终快照（初始场景加载不派发 `sceneChange`，由 `ready` 覆盖）。

## 宿主命令（S2b）

三个命令都返回 Promise；失败时 reject 的 `Error` 带 `code` 字段，错误码在客户端
参数校验、服务端 ack、断线清理之间保持一致：

| code | 触发 |
| --- | --- |
| `invalid-name` | 名字清洗后为空，或超过 12 个字符；不会静默截断。 |
| `bad-scene` | `switchScene` / `teleport` 的目标场景不在 `sceneOrder` 白名单内。 |
| `not-walkable` | 传送坐标含非有限值、越界或落在墙 / 家具内（按目标场景导航判定）。 |
| `not-authorized` | 联机传送未开放：服务端未以 `ALLOW_TELEPORT=1` 启动，或页面未注入 `window.F11_ALLOW_TELEPORT`。 |
| `unknown-scene` / `same-scene` / `too-frequent` / `scene-unwalkable` | `switchScene` 透传现有 `switch-scene` 的服务端拒绝原因。 |
| `busy` / `switch-failed` / `disconnected` / `destroyed` | 本地并发、连接变化或实例销毁导致命令未能完成。 |

- **setName**：服务端复用 join 的姓名清洗（NFC、去控制字符、合并空白），
  写回 schema 后所有同房间客户端通过 state patch 更新；`name-changed` 同时是
  发起者的 ack 与广播消息，非法名字只回给发起者且不改变状态。自己的名字牌
  原地重绘，其他玩家的名字牌在 `peers` 同步时更新。
- **switchScene**：与场景按钮 / 电梯共用 `switch-scene` 通道；成功时
  `sceneChange` 事件与 Promise 各只触发一次，失败时只 reject 一次并保留原场景。
  切换在途时的第二次调用返回 `busy`。
- **teleport**：单机直接走到同一套 `teleportCheck`（场景白名单 + 导航可走）；
  联机是否允许由**服务端** `ALLOW_TELEPORT` 决定，页面里的
  `window.F11_ALLOW_TELEPORT` 只用于提前返回同样的 `not-authorized`，伪造它
  不能让服务端执行传送。服务端通过后返回权威坐标；跨场景会释放原座位并重建场景。
  传送在途时暂停 pose 上报，避免旧坐标覆盖刚确认的落点。

## 调试命名空间

DEV 构建只暴露一个 `window.__f11Debug` 对象（场景 / 灯光 / 测试入口都在这里），
`destroy()` 时移除；不再向 `window` 逐个挂 `__f11*`。

`debug().interact` / `debug().interactStates` 里的 `lightsOn` / `screenLowered` 是
**deprecated 别名**：只在该场景状态表真的声明了 `lights` / `screen` 键时输出
（办公室有两者，2F 只有 `lightsOn`；天台没有 state 物件，状态表与别名都是空 `{}`）。
新代码 / 新脚本请直接读 `interact.lights` / `interact.screen`；现有 headless 脚本
迁移完成后删除别名。

## 验证

```sh
npm test                   # 140 项纯逻辑测试（配置 golden、版本闸门、网络清理、演示页片段/事件摘要）
npm run test:leak          # 场景切换 5 次资源稳定（需本机 Chrome）
npm run test:sdk           # 同页 createSpace → destroy 10 次 + 事件/幂等检查
npm run test:sdk-events    # 联机 ready/join/peers/interact/sceneChange/status
npm run test:sdk-commands  # S2b：改名延迟 / 非法名 / 默认拒绝传送 / ALLOW_TELEPORT=1 / ack 唯一
npm run test:embed         # S2c + S5：宿主 ready/事件/命令/幂等/resize/destroy、跨域白名单、
                           #       build:site 产物、demo 页事件日志/换主题/移动端（需本机 Chrome）
```

## 配置与代码边界（S1b）

场景数据在 `config/scenes/*.json`，builder 只负责外观：

| 内容 | 来源 |
| --- | --- |
| 区域 / 碰撞 / 座位 / 家具 / 目的地 / 相机 / `spawn` | 配置 JSON |
| `zones[].build` | 配置 JSON（必填，无回退） |
| `interactable.center` / `radius` | 配置 JSON；builder 按 center 摆放，客户端与服务端共用 radius |
| `interactable.initial`（`kind: "state"`） | 配置 JSON；灯 / 投影幕 / 未来展位的持久初始值 |
| 电梯网络 `elevators` | 代码（v1 尚无电梯坐标） |
| 状态表键 | 配置里的 `interactables[].id`（例如 `lights` / `screen`）；服务端 schema 与客户端缓存共用 |
| builder 材质 / 灯光 / 装饰 | 代码（本阶段不数据化） |
| `space` 元数据 | 配置（合并时取第一份 office） |
| `spawn` 与 `destinations.entry` | 配置；加载时断言两者一致 |

状态表合并（`mergeInteractState`）只接受当前场景配置声明过的键，服务端广播里多出来的
未知物件一律忽略（防止伪造消息 / 旧客户端写坏本地状态）。因此**新增 state 物件必须两端
同时升级**：配置（`interactables[]` 的 `kind: "state"` + 可选 `initial`）与代码（`stateVisuals`
视觉注册 / 服务端交互逻辑）。旧客户端会静默忽略未知键——不报错，但也不会显示新物件的状态。

`configHash` 只覆盖 JSON；`buildVersion`（`package.json` version）覆盖代码。
两者由 `/health` 和 join ack 暴露，服务端 join 时强制要求并校验，宿主不需要
自行处理版本比较；不一致时 SDK 通过 `status` 事件给出可读提示，单机场景仍可运行。

**wire 结构变更必须 bump `buildVersion`**：Colyseus schema / `interact` 报文形状变化
（例如 S1c 的 `objects: t.map('boolean')`）时，即使配置 JSON 没变也要递增
`projects/f11-office/package.json` 的 version 并重新构建，`/health.buildVersion` 会跟着变。
否则「新配置 + 旧 buildVersion」可能通过版本闸门，却因为客户端读不到新字段而静默失去
灯 / 投影幕同步。

注意 `buildVersion` 只覆盖 wire 结构（schema / 报文形状）；纯渲染差异（几何、材质、
观感调整）不会触发版本校验，这类改动只需重新构建并在 PR 描述里说明。

## 主题 token（S3a）

配置的 `space.theme` 提供默认品牌与配色；`options.theme` 与 `setTheme(patch)`
都只合并传入的字段。S3b 起每个场景 JSON 可以带自己的 `space.theme`，切场景时
（如 `switchScene('showroom')`）会改用该场景的品牌名 / palette，`options.theme`
与运行期 `setTheme()` 的局部覆盖继续叠加在场景主题之上：

```js
const space = createSpace(container, {
  name: '访客',
  theme: { palette: { accent: '#ff0066' } },
});

space.setTheme({
  brand: { name: '客户品牌', logoText: 'CB' },
  palette: { accent: '#0d6efd', background: '#f2f5ff' },
});
```

应用点：

- `palette.*` → `--f11-accent` / `--f11-background` / `--f11-surface` /
  `--f11-text` CSS 变量（状态栏、按钮、卡片、徽标）；
- `brand.name` / `brand.logoText` / `brand.logoUrl` → 状态栏品牌徽标（文字走
  `textContent`；URL 与配置校验共用 `src/safeUrl.js`：不超过 2048 字符，只接受
  http(s) 或相对路径，拒绝 `javascript:` / `data:` 与 `.` / `..` 路径段）；
- `palette.accent` → office LED、展位灯带、kiosk 屏、角色光环、寻路点；
- 配置不会被拼进 `innerHTML` 或 `cssText`，颜色必须是 6 位 hex。
- `applyTheme` 只写 CSS 变量、品牌文字与 `meta[name="theme-color"]`；`destroy`
  会恢复创建前的变量值与 meta content（原属性不存在则删除），不写宿主
  `dataset`。

> 边界：`palette` 覆盖入口按钮、状态栏、卡片、徽标、时间面板、场景提示、电梯提示、
> 房间状态、小地图标题等 **UI 界面**（以及 `accent` 材质：LED、灯带、kiosk 屏、角色光环、
> 寻路点）；**不覆盖** 3D 表面颜色（地板 / 墙面 / 家具本体材质由 `theme.materials` 控制）
> 与其余语义状态色（成功 / 警告 / 错误、联机在线状态等仍用固定色）。

### 单实例限制

accent 材质登记在模块级集合里（office.js / furniture.js 在模块加载时创建共享
材质），因此**同一个页面只应创建一个 `createSpace` 实例**。同页多实例会共享
同一批 3D 强调材质，一个实例 `setTheme` 会同时改变另一个实例的颜色；CSS 变量
与 DOM 覆盖层也按 id 查找，多实例会互相覆盖。需要同页多实例时应改成按实例
登记并在 `destroy` 注销，属于后续切片。

## iframe 嵌入（S2c）

宿主不需要构建工具：把 `embed.html` 放进 `<iframe>`，用原生 `postMessage` 收发即可。
直接打开 Pages 上的 `projects/f11-office/embed.html` 会看到同源宿主示例（ready 信息、
事件日志、命令按钮、尺寸切换）；示例里的宿主脚本就是最小接入代码，可原样复制。

> 面向客户的完整接入路径（15 分钟、演示页、最小宿主、配置字段、部署与 FAQ）
> 见 [`INTEGRATION.md`](INTEGRATION.md)。`demo.html` 是展厅演示页，
> `host-minimal.html` 是约 10 行 JS 的最小宿主。

### 最小接入（同源）

```html
<iframe id="f11"
        src="/vibe-coding-repo/projects/f11-office/embed.html?space=f11-office&scene=office"
        style="width:100%;aspect-ratio:16/9;border:0"
        title="F11 办公室"></iframe>
<script>
  const frame = document.getElementById('f11');
  const target = location.origin; // 跨域时改成 iframe 页面的 origin
  window.addEventListener('message', event => {
    // 宿主侧同样要校验来源，不要只信 event.data。
    if (event.source !== frame.contentWindow || event.origin !== target) return;
    const message = event.data;
    if (!message || typeof message !== 'object') return;
    if (message.type === 'f11:ready') {
      console.log('ready', message.version, message.configHash);
      frame.contentWindow.postMessage({
        type: 'f11:init',
        protocol: 1,
        name: '访客',
        scene: 'office',
        theme: { palette: { accent: '#168673' } },
      }, target);
    }
    if (message.type === 'f11:event') console.log(message.event, message.payload);
    if (message.type === 'f11:response') {
      console.log(message.id, message.ok, message.result, message.error);
    }
  });

  let seq = 0;
  function command(method, args) {
    const id = ++seq; // 重试时复用同一个 id，iframe 不会重复执行副作用
    frame.contentWindow.postMessage(
      { type: 'f11:command', protocol: 1, id, method, args }, target);
  }
</script>
```

### 同源 / 跨域

| 场景 | 需要做什么 |
| --- | --- |
| 同源（Pages 上相对路径） | 不需要额外配置；same-origin 始终在白名单里。 |
| 跨域 | iframe URL 加 `&origin=https://host.example`（多个用逗号分隔）。宿主发消息时 `targetOrigin` 用 iframe 页面的 origin。 |
| 沙箱 iframe | 必须带 `allow-scripts allow-same-origin`；不透明 origin（`null`）不在白名单模型内。 |

> **安全边界**：URL 上的 `origin` 只决定「这个实例愿意和哪些父窗口通信」，不是
> 防嵌入授权。任何站点都可以加载公开的 `embed.html` 并声明自己的 origin。要限制
> 谁能嵌入，部署方需在加载 `embed.js` 之前设置权威白名单
> `window.F11_EMBED_ALLOWED_ORIGINS = ['https://host.example']`（设置后 URL 参数
> 只能被忽略、不能扩大），并在静态服务器上配置 CSP `frame-ancestors`。

iframe 在处理任何消息前依次检查：`event.source === window.parent`、`event.origin`
在白名单内、消息是对象且 `type` 属于 `f11:init` / `f11:command`。第一条合法消息会
锁定唯一父 origin；之后来自其他白名单 origin 的消息也会被忽略。畸形消息不会抛错：
无法关联 id 的静默丢弃，有 id 的结构错误回 `bad-args` / `unknown-method`。

### 消息表

| 方向 | type | 字段 |
| --- | --- | --- |
| 父 → iframe | `f11:init` | `protocol?`、`theme?`、`name?`、`scene?`、`configUrl?`、可选 `buildVersion?` / `configHash?` 回显 |
| 父 → iframe | `f11:command` | `protocol?`、`id`（字符串或有限数字，必填）、`method`、`args` |
| iframe → 父 | `f11:ready` | `protocol`、`version`（= `buildVersion`）、`buildVersion`、`configHash`、`schemaVersion`、`space`、`scene`、`scenes`、`capabilities`、`configUrl:false`、`state`、`theme` |
| iframe → 父 | `f11:event` | `protocol`、`event`、`payload` |
| iframe → 父 | `f11:response` | `protocol`、`id`、`ok`、`result?` 或 `error:{ code, message }` |

- `f11:ready` 在挂载后发送一次；`state` 是当时的 `getState()` 快照，`scene` 同时带
  `requested`（URL 请求值）与 `supported`。
- 父窗口应在收到 ready 后再发 init / 命令。锁定父 origin 之前，iframe 最多缓存
  64 条事件，收到合法消息后按顺序补发。
- **版本握手**：ready 广播 `version` / `configHash`；init 可选回显 `protocol`、
  `buildVersion`、`configHash`。不一致时 iframe 不应用 init，并回
  `protocol-mismatch` / `version-mismatch` / `config-mismatch` 错误事件。
- init 的 `configUrl` 当前只做 URL 校验并回 `warning: config-url-unsupported`：
  场景仍来自编译期登记，外部配置注入是后续切片。

### 命令表

| method | args | result | 主要错误码 |
| --- | --- | --- | --- |
| `setName` | `{ name: string }`（也接受字符串） | 清洗后的名字 | `invalid-name`、`busy`、`disconnected` |
| `switchScene` | `{ sceneId: string }`（也接受字符串） | `{ sceneId, label }` | `bad-scene`、`same-scene`、`busy`、`too-frequent`、`scene-unwalkable`、`unknown-scene` |
| `setTheme` | 主题 patch 对象 | 更新后的完整 theme | `bad-theme` |
| `teleport` | `{ sceneId?, x, z }` | `{ sceneId, x, z }` | `not-authorized`（联机默认）、`not-walkable`、`bad-scene`、`busy` |
| `getState` | — | `getState()` + `theme` + `space` + `scenes` | `destroyed` |
| `destroy` | — | `{ destroyed: true }` | — |

- 每条命令必须有 `id`；相同 id 的重试会回放第一次响应，副作用只执行一次。响应按
  `id` 关联，可以并发发送、乱序返回。
- 参数结构错误在进入 SDK 前拦截：缺 id / 非法 id 静默忽略（无法安全关联响应），
  未知 method → `unknown-method`，参数形状错误 → `bad-args`。其余错误码沿用 S2b
  的 SDK 契约，`error.message` 可直接展示。
- `teleport` 的授权仍在服务端：联机默认 `not-authorized`，只有服务端以
  `ALLOW_TELEPORT=1` 启动才可能成功；iframe 内没有可伪造的本地开关。

### 事件表

| event | 负载 |
| --- | --- |
| `join` | 自己加入房间（SDK `join` 负载） |
| `peers` | 同场景在线列表变化（SDK `peers` 负载） |
| `interact` | 一次互动生效（SDK `interact` 负载；联机等服务器回显） |
| `sceneChange` | 场景切换完成（SDK `sceneChange` 负载） |
| `status` | 联机状态文案变化（SDK `status` 负载） |
| `error` | `{ code, message, reason? }`；内部 `cause` 已剥离 |
| `resize` | `{ width, height, dpr }`，容器尺寸变化 |
| `init` | `{ applied: ['theme','name','scene'], configUrl: boolean }` |
| `warning` | `{ code, message }`，例如 `config-url-unsupported`、URL `unknown-space` / `bad-scene` |

`destroy` 命令执行后不再派发事件；消息监听、ResizeObserver、SDK 订阅全部移除。
宿主直接移除 iframe 时，`pagehide` 也会触发同样的清理。

### URL 参数

| 参数 | 说明 |
| --- | --- |
| `space` | 空间 id，默认 `f11-office`（`office` 是别名）。其他值回退默认并回 `unknown-space` warning。 |
| `scene` | 初始场景，默认 `office`；可选 `office` / `office-2f` / `rooftop` / `showroom`。非法值回退并回 `bad-scene` warning。 |
| `origin` / `allowedOrigins` | 逗号分隔的父页面 origin 白名单；同源始终允许。 |
| `embed=1` | 顶层直接打开时也挂载 3D（不走内联示例宿主）。 |

### 尺寸与联机地址

- `#f11-embed` 是 `inset:0` 的容器；`ResizeObserver` 同时驱动 SDK 渲染尺寸并向
  父级发 `resize`。宿主调整 iframe 宽高后 canvas 会跟随。
- embed.html 与 index.html 一样只认 `window.F11_OFFICE_SERVER`（默认同源），
  **不读取 URL 的 `server` 参数**。自托管时若要指向独立 Colyseus，请在 embed.html
  的 module 之前注入这个全局（与 index.html 的部署方式一致）。
- DEV 构建暴露 `window.__f11Embed.debug()`，可观察
  `destroyed / sdkListeners / pending / outbox / resizeObserving`，用于验证销毁无残留。

## 场景来源

运行时场景不是自动扫描目录，而是编译期登记：

1. 新增 `config/scenes/<id>.json`；
2. 在 `src/layout.js` 的 `sceneSources` 登记（顺序即 `sceneOrder`）；
3. 重新运行 `npm run build:site` 并提交产物。

`config/examples/furniture-gallery.json` 只用于测试家具注册表，没有登记进
`sceneSources`，不会出现在页面里。宿主通过 `options.config` 注入任意配置尚未
实现（后续切片）。

## 本切片不做

- 通过 `options.config` / `f11:init.configUrl` 注入任意场景配置。当前 `configUrl`
  只做 URL 校验并回 warning；运行时场景仍来自编译期登记。
- 同一页面多个 `createSpace` 实例（主题材质与 DOM id 仍是单实例设计）。
