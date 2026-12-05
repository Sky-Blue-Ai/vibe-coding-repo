# f11-office 接入指南（S5）

把 3D 办公室 / 展厅嵌进你自己的页面：一个 `<iframe>` + 一段 `postMessage`，
不需要引入 Three.js、不需要构建工具，也不需要改你的技术栈。

- 客户演示页：<https://sky-blue-ai.github.io/vibe-coding-repo/projects/f11-office/demo.html>
- iframe 壳：<https://sky-blue-ai.github.io/vibe-coding-repo/projects/f11-office/embed.html>
- 最小宿主示例：<https://sky-blue-ai.github.io/vibe-coding-repo/projects/f11-office/host-minimal.html>

> 这篇文档面向接入方（客户 / 前端 / 部署）。更细的 SDK API、错误码与
> wire 结构见 [`SDK.md`](SDK.md)，Docker / 反向代理 / 故障排查见 [`DEPLOY.md`](DEPLOY.md)。

---

## 0. 15 分钟从零到嵌入

| 时间 | 做什么 | 看哪里 |
| --- | --- | --- |
| 0–2 分钟 | 打开演示页，确认展厅和事件日志正常 | `demo.html` |
| 2–5 分钟 | 复制「同源」片段，保存为 `host.html`，和 `embed.html` 放在同一站点 | 本文 3.1 |
| 5–8 分钟 | 改 `scene` / 主题，确认 `f11:ready`、`sceneChange`、`interact` | 本文 3.3 / 4 |
| 8–11 分钟 | 跨域：给 iframe URL 加 `origin`，宿主用 iframe 的 origin 发消息 | 本文 3.2 |
| 11–15 分钟 | 需要联机时部署 Colyseus，并把 `wss://` 地址写进 `embed.html` | 本文 6 / 7 |

先跑起来，再按需定制。下面的片段都可以直接粘贴。

---

## 1. 先看效果

```bash
cd projects/f11-office
npm ci
npm run dev
```

打开 <http://127.0.0.1:5173/demo.html>：

- 左侧是 iframe 里的展厅：可漫游、点击展位灯、跟着「上一站 / 下一站」导览。
- 右侧实时显示 `join` / `interact` / `sceneChange` / `status` 事件。
- 「一键换主题」调用 `setTheme`，「复制接入代码」给出同源 / 跨域两段宿主代码。
- 窄屏（≤980px）自动变成单列，适合手机打开。

同源的 `embed.html` 直接打开时会显示 S2c 的宿主示例；`host-minimal.html`
是约 10 行 JS 的最小宿主，适合对照阅读。

---

## 2. 三种使用方式

| 方式 | 适合 | 入口 |
| --- | --- | --- |
| 客户演示页 | 给客户看效果、讲能力边界 | `demo.html` |
| iframe 嵌入 | 把展厅放进现有网站 / 落地页 / 后台 | `embed.html` |
| 最小宿主 | 验证路径、origin、postMessage 是否通 | `host-minimal.html` |

`embed.html` 是一个 **无宿主依赖** 的页面：它自己加载 3D 运行时、创建
`createSpace`，通过 `postMessage` 接收宿主命令、转发 SDK 事件。宿主只需要
一个容器和消息监听。

---

## 3. iframe 接入

### 3.1 同源（推荐，最少配置）

把 `embed.html` 和宿主页放在同一个 origin（同一个域名 / 端口 / 协议），
iframe URL 不需要 `origin` 参数。

```html
<!-- 1) 一个容器 -->
<div id="f11-mount"></div>

<script>
  // 2) 创建 iframe（部署后把 URL 换成你的 embed.html 地址）
  const url = new URL('https://sky-blue-ai.github.io/vibe-coding-repo/projects/f11-office/embed.html');
  url.searchParams.set('embed', '1');
  url.searchParams.set('space', 'f11-office');
  url.searchParams.set('scene', 'showroom');

  const theme = {
    brand: { name: 'F11 设计周', logoText: 'F11' },
    palette: { accent: '#b4552f', background: '#f4efe6', surface: '#fffaf0', text: '#2c2620' },
  };
  const frame = document.createElement('iframe');
  frame.title = 'F11 展厅';
  frame.allow = 'fullscreen';
  frame.style.cssText = 'width:100%;height:640px;border:0;border-radius:16px';
  document.getElementById('f11-mount').appendChild(frame);

  // 3) 先挂监听，再设 src：同源缓存命中时 ready 可能早于监听器
  const embedOrigin = url.origin;
  window.addEventListener('message', event => {
    if (event.source !== frame.contentWindow || event.origin !== embedOrigin) return;
    const message = event.data || {};
    if (message.type === 'f11:ready') {
      frame.contentWindow.postMessage(
        { type: 'f11:init', protocol: 1, name: '访客', theme },
        embedOrigin,
      );
    }
    if (message.type === 'f11:event') console.log('[f11]', message.event, message.payload);
  });
  frame.src = url.href;
</script>
```

要点：

- **先挂监听再设 `src`**。`embed.html` 会立刻发 `f11:ready`，晚挂会漏掉。
- 宿主必须校验 `event.source === frame.contentWindow` 和 `event.origin === embedOrigin`。
- 同源时 URL 不需要 `origin` 参数；same-origin 永远在白名单里。
- `setTheme` / `switchScene` 等命令的 `postMessage` 第二参数也用 `embedOrigin`
  （不是 `*`）。

### 3.2 跨域

宿主页在 `https://your-site.example`，`embed.html` 在另一个域名时：

1. 在 iframe URL 上加 `origin`，值是 **宿主页面的 origin**（协议 + 域名 + 端口，
   不要带路径）；多个宿主用逗号分隔。
2. 宿主发消息时 `targetOrigin` 用 **iframe 页面的 origin**。
3. 部署方可以用 `window.F11_EMBED_ALLOWED_ORIGINS` 锁定权威白名单；设置后
   URL 的 `origin` 只能被忽略、不能扩大授权。需要限制「谁能嵌」时还要在静态
   服务器加 CSP `frame-ancestors`。

```html
<div id="f11-mount"></div>

<script>
  const url = new URL('https://sky-blue-ai.github.io/vibe-coding-repo/projects/f11-office/embed.html');
  url.searchParams.set('embed', '1');
  url.searchParams.set('space', 'f11-office');
  url.searchParams.set('scene', 'showroom');
  // 关键：跨域时必须把宿主 origin 写进白名单
  url.searchParams.set('origin', location.origin);

  const theme = { brand: { name: '你的品牌' }, palette: { accent: '#2563eb' } };
  const frame = document.createElement('iframe');
  frame.title = 'F11 展厅';
  frame.allow = 'fullscreen';
  frame.style.cssText = 'width:100%;height:640px;border:0;border-radius:16px';
  document.getElementById('f11-mount').appendChild(frame);

  const embedOrigin = url.origin; // iframe 的 origin，不是宿主 origin
  window.addEventListener('message', event => {
    if (event.source !== frame.contentWindow || event.origin !== embedOrigin) return;
    const message = event.data || {};
    if (message.type === 'f11:ready') {
      frame.contentWindow.postMessage(
        { type: 'f11:init', protocol: 1, name: '访客', theme },
        embedOrigin,
      );
    }
    if (message.type === 'f11:event') console.log('[f11]', message.event, message.payload);
  });
  frame.src = url.href;
</script>
```

跨域还需要注意：

- 页面必须是 `http(s)`。`file://` 的 origin 是 `null`，不在白名单模型内。
- sandbox iframe 必须同时带 `allow-scripts allow-same-origin`。
- **联机用 `wss://`**：HTTPS 页面不能连接 `ws://`（混合内容会被浏览器拦截）。
  静态托管（GitHub Pages / S3 / Nginx）本身没有 WebSocket 服务，需要把
  `server/` 单独部署，并在 `embed.html` 的入口 module 之前写：

  ```html
  <script>window.F11_OFFICE_SERVER = 'wss://office.example.com'</script>
  ```

  这个全局变量只能由部署方在 **iframe 页面内** 设置，宿主无法从外部注入；
  出于安全原因也不支持 URL 的 `server` 参数。跨域联机还要放行 Colyseus
  matchmake 的 CORS 预检并透传 `Access-Control-*`，详见 [`DEPLOY.md`](DEPLOY.md) 第 5.4 节。

### 3.3 URL 参数

| 参数 | 默认值 | 说明 |
| --- | --- | --- |
| `space` | `f11-office` | 空间 id；`office` 是别名。非法值回退默认并回 `unknown-space` warning。 |
| `scene` | `office` | 初始场景：`office` / `office-2f` / `rooftop` / `showroom`。非法值回退并回 `bad-scene` warning。 |
| `origin` / `allowedOrigins` | 空 | 逗号或空白分隔的父页面 origin 白名单；同源始终允许。 |
| `embed=1` | 否 | 顶层直接打开 `embed.html` 时也挂载 3D（不走内联示例宿主）。 |

> 初始 `scene` 与同源单机切换现在可以连续使用：URL 切到 showroom 后再发
> `switchScene` 不会误报 `busy`（S5 修复了本地切换未清理在途状态的问题）。

---

## 4. 配置字段

场景数据在 `config/scenes/*.json`，schema v1 由 `src/config/validator.js`
校验；运行期通过 `src/layout.js` 登记，**不支持从 URL 注入任意配置**。
字段的完整校验规则见 [`config/schema.md`](config/schema.md)。

### 4.1 `space`（空间元数据）

| 字段 | 说明 |
| --- | --- |
| `space.id` / `space.label` | 空间 id 与展示名；showroom 是 `f11-showroom` / `F11 设计周展厅`。 |
| `space.defaultScene` | 默认场景；iframe 未带 `scene` 时使用。 |
| `space.theme.brand` | `name`、`logoText`、可选 `logoUrl` / `logoImage` / `fontFamily`。 |
| `space.theme.palette` | `accent` / `background` / `surface` / `text`，必须是 6 位 hex。 |
| `space.theme.materials` | 木 / 金属 / 织物 / 石材 / 植物等材质色板，当前主要供 builder 使用。 |

### 4.2 `scenes[]`（一个场景）

| 字段 | 说明 |
| --- | --- |
| `id` / `label` / `floorLabel` / `mapTitle` | 场景标识与 UI 文案。 |
| `spawn` / `spawnYaw` | 出生点与朝向；`spawn` 必须与 `destinations.entry.point` 一致。 |
| `build` | `office` / `zones` / `roof` / `floor2`；展厅是纯 JSON 的 `zones`。 |
| `camera` | 地面轮廓、俯视相机、跟随相机参数。 |
| `destinations[]` | 场景级目的地（入口 / 展位 / 会议室等）。 |
| `tour.waypoints[]` | 导览站点：`point`、可选 `label` / `yaw` / `dwell`；展厅有 4 站。 |
| `zones[]` | 区域、墙、碰撞、座位、家具、地签、互动物件、小地图。 |

### 4.3 `zones[].interactables[]`（可点击物件）

| 字段 | 说明 |
| --- | --- |
| `id` | 场景内唯一；`interact` 事件和状态表都用它。 |
| `kind` | `state`（持久开关，适合灯 / 屏幕）或 `pulse`（一次性动画）。 |
| `label` | 交互提示。 |
| `center` / `radius` | 平面中心与交互半径；客户端和服务端共用。 |
| `actions` | `state` 用 `toggle`，`pulse` 用 `start`。 |
| `initial` | `state` 的初始值；展厅的 4 盏展位灯默认 `true`。 |

展厅里可点击的是 `spot-a` ~ `spot-d` 四盏展位聚光灯；点击后 `interact`
事件的 `state` 会变成 `{ "spot-a": false }` 这样的表。

### 4.4 版本字段

| 字段 | 覆盖范围 | 用途 |
| --- | --- | --- |
| `schemaVersion` | 配置结构 | 当前只接受 `1`。 |
| `configHash` | `config/scenes/*.json` 数据 | 客户端 / 服务端 join 时比对。 |
| `buildVersion` | wire 结构 / 代码（`package.json` version） | `/health`、join ack 与 iframe ready 都暴露。 |

**wire 结构**（Colyseus schema / `interact` 报文形状）变化时，即使 JSON 没变
也要递增 `projects/f11-office/package.json` 的 `version` 并重新构建；纯几何 /
材质 / 观感调整不需要 bump。

### 4.5 修改后怎么发布

1. 改 `config/scenes/*.json`（新增场景还要在 `src/layout.js` 的 `sceneSources` 登记）；
2. `npm test` 校验 schema / 寻路 / 黄金数据；
3. `npm run build:site` 重新生成 `public/projects/f11-office/` 并提交产物；
4. 根目录 `npm run build`，让工作台把静态产物复制进 `dist/`。

---

## 5. 主题定制

默认主题来自场景 JSON 的 `space.theme`；宿主可以在 `f11:init` 里传 `theme`，
运行期再发 `setTheme` 命令局部覆盖。**不重建场景、不刷新页面**。

```js
// init 时应用
frame.contentWindow.postMessage({
  type: 'f11:init',
  protocol: 1,
  name: '访客',
  theme: {
    brand: { name: '客户品牌', logoText: 'CB' },
    palette: { accent: '#0d6efd', background: '#f2f5ff', text: '#172033' },
  },
}, embedOrigin);

// 运行期换主题
frame.contentWindow.postMessage({
  type: 'f11:command',
  protocol: 1,
  id: 7,
  method: 'setTheme',
  args: { palette: { accent: '#ff2d95' }, brand: { name: '夜展' } },
}, embedOrigin);
```

应用范围：

- `palette.*` → 状态栏、按钮、卡片、徽标、小地图标题、场景提示等 UI 的 CSS 变量；
- `brand.name` / `logoText` / `logoUrl` → 状态栏品牌徽标；
- `palette.accent` → LED、展位灯带、kiosk 屏、角色光环、寻路指示等 3D 强调材质。

边界：**不覆盖** 地板 / 墙面 / 家具本体颜色（由 `theme.materials` 与 builder
决定），也不覆盖成功 / 警告 / 错误与联机在线状态等语义色。颜色必须是 6 位
hex（`#RRGGBB`）；未知字段会返回 `bad-theme`，不会静默忽略。demo 页的
「自定义主色」是同一套机制。

---

## 6. 联机

- 页面和 WebSocket 服务**同源**时，什么都不用配，客户端自动连接。
- 静态托管时页面没有 Node 服务，会进入「单人模式」：3D、寻路、场景切换、
  单机互动都可用，但没有其他访客。要联机，部署 `server/` 后在 `embed.html`
  里设置 `window.F11_OFFICE_SERVER = 'wss://…'`。
- 联机状态通过 `status` 事件给出可读文案；`join` 在自己加入房间时触发，
  `peers` 在同场景成员 / 座位 / 名字变化时触发。
- GitHub Pages 只能托管静态文件，不能运行 WebSocket；线上 demo 默认是单人模式。
- `teleport` 联机默认 `not-authorized`，只有服务端以 `ALLOW_TELEPORT=1`
  启动才可能成功，坐标仍由服务端校验；客户端伪造开关无效。

---

## 7. 部署

### 7.1 Docker（推荐自托管）

```bash
# 仓库根目录
docker compose up -d --build
# 页面 http://localhost:3000/demo.html
# 探针 http://localhost:3000/health
```

`docker compose down` 停止。环境变量：`PORT`、`OFFICE_HOST`、`ALLOW_TELEPORT`。

### 7.2 静态站点 + 独立 WS

```bash
cd projects/f11-office
npm ci
npm run build        # → dist/，base 为 /
npm run build:site   # → ../../public/projects/f11-office/，base 为 /vibe-coding-repo/
npm start            # 同源托管 dist/ + WebSocket，默认 3000
```

把 `dist/` 放进任意静态服务器（Nginx / S3 / Pages），把 `server/` 部署到
支持 Node 22 + WebSocket 的机器，再设置 `window.F11_OFFICE_SERVER`。
自建静态站要确保 `demo.html`、`embed.html`、`assets/` 在同一目录层级。

### 7.3 HTTPS / wss

HTTPS 页面只能用 `wss://`；反向代理要放行 `Upgrade` / `Connection`。
Caddy 示例：

```caddyfile
office.example.com {
  reverse_proxy 127.0.0.1:3000
}
```

Nginx / CORS 边界 / 故障排查见 [`DEPLOY.md`](DEPLOY.md)。

### 7.4 版本对齐

静态前端与 WS 服务必须来自**同一个 commit**。发布时：

1. 递增 `projects/f11-office/package.json` 的 `version`（仅 wire 变更时）；
2. 重新 `build:site` 并提交产物；
3. 部署同一 commit 的服务端。

状态栏出现「客户端/服务端版本不一致」时，对比两端 `/health` 的
`configHash` / `buildVersion`。

---

## 8. 常见问题（FAQ）

| 现象 | 原因 / 处理 |
| --- | --- |
| 打开是空白 / 收不到 `f11:ready` | 路径不对（`embed.html` 与宿主不在同一目录）、用 `file://` 打开、监听器晚于 `src`、或 iframe 跨域但 URL 没带 `origin`。先看 `host-minimal.html`。 |
| 跨域宿主收不到任何消息 | `origin` 参数必须等于宿主页面的 origin（协议 + 域名 + 端口）；宿主发消息的 `targetOrigin` 必须是 iframe 的 origin。部署方锁定 `F11_EMBED_ALLOWED_ORIGINS` 时，URL 参数不能扩大白名单。 |
| 状态栏一直「单人模式」 | GitHub Pages 没有 WS 服务，或 `F11_OFFICE_SERVER` 未设置 / 不可达 / 写成 `ws://` 导致混合内容。检查 `/health` 与浏览器控制台。 |
| `setTheme` 返回 `bad-theme` | 颜色不是 6 位 hex，或传了未知字段；`brand.logoUrl` 还必须是 http(s) / 相对路径。 |
| 点击展位灯没有 `interact` | 需要先走近展位再点击灯带；单机模式也会本地派发 `interact`，但不会同步给其他访客。 |
| 移动端被页面手势抢走 | iframe 内 3D 用 pointer 事件；宿主页避免在 iframe 区域做 `touch-action` 拦截。demo 页在 ≤980px 自动单列，可直接参考。 |
| 想换场景 / 品牌 / 展位 | 换 URL `scene`（office / office-2f / rooftop / showroom），或改 `config/scenes/*.json` 的 `space.theme`；新增展位改 `interactables[]`。运行时换主题用 `setTheme`。 |
| 控制台报 WebGL 不可用 | 浏览器 / 环境禁用了 WebGL；换启用 WebGL 的浏览器，或在无 GPU 环境用 `--use-angle=swiftshader` 的 Chrome 跑测试。 |
| iframe 里出现两条 `interact` | 联机互动由服务端广播统一派发，发起者不会收到两条；若宿主自己也监听 SDK 又转发一次，注意去重。 |
| 想限制谁能嵌入 | URL `origin` 只是通信白名单，不是防嵌入授权；部署方设置 `F11_EMBED_ALLOWED_ORIGINS` 并加 CSP `frame-ancestors`。 |

---

## 9. 验证清单

```bash
cd projects/f11-office
npm test               # 140 项纯逻辑 / 配置 / 事件协议测试
npm run test:embed     # 真实 Chrome：宿主协议 + build:site 产物 + demo 页 + 移动端

npm run build:site
cd ../..
npm run build
git diff --exit-code public/projects/f11-office   # 产物必须与源码同步
```

`test:embed` 覆盖：

- `f11:ready` 的 version / configHash / scenes / capabilities；
- `join` / `peers` / `interact` / `sceneChange` / `status` 转发；
- `setName` / `switchScene` / `getState` / `setTheme` / `teleport` 响应；
- 畸形消息、重复 id、跨域白名单、resize、destroy 无残留；
- 客户演示页：展厅 `sceneChange`、主题切换、场景切换、同源 / 跨域片段、
  390px 单列布局。

---

## 10. 文件索引

| 文件 | 作用 |
| --- | --- |
| `demo.html` | 客户演示页：iframe + 事件日志 + 换主题 + 复制接入代码。 |
| `host-minimal.html` | 约 10 行 JS 的最小宿主，可直接打开验证。 |
| `embed.html` | iframe 壳 / postMessage 入口。 |
| `src/sdk/embed.js` | SDK 事件 ↔ `postMessage` 的桥接。 |
| `src/sdk/embedProtocol.js` | 消息结构、origin 白名单、幂等（纯函数）。 |
| `src/demo/hostDemo.js` | 演示页宿主接线。 |
| `src/demo/hostTools.js` | 演示页纯函数：URL / 片段 / 事件摘要 / 主题预设。 |
| `config/scenes/showroom.json` | 展厅配置（主题、展位、导览）。 |
| `SDK.md` | SDK API、事件、命令与错误码。 |
| `DEPLOY.md` | Docker、静态托管、HTTPS / wss、CORS、排障。 |