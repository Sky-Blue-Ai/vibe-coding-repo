# VIBE LAB · Vibe Coding 实验室工作流

> 从一句想法，到一个能上线的产品。一套可交互的 Vibe Coding 学习地图与标准开发工作流。

**线上地址**：<https://sky-blue-ai.github.io/vibe-coding-repo/>

## 它是什么

- **交互式学习地图**：11 个章节，覆盖从「认识 Vibe Coding」到「部署迭代维护」的完整路径
- **标准开发工作流**：10 步 4 阶段（准备 → 视觉 → 开发 → 交付）的可复用建站流程
- **项目实战**：工作台接入的第一个真实项目「f11-office · 办公室漫游」（Three.js 3D + Colyseus 联机），以及 4 个由易到难的实战练习（小游戏 → 全栈工具 → AI SaaS → Agent）
- **Prompt 模板库**：6 个可直接复制使用的 AI 协作模板
- **交付检查清单**：上线前逐项打勾，勾选进度自动保存在浏览器

## 技术栈

| 层 | 选型 |
|---|---|
| 前端 | React 18 + Vite 6 + Tailwind CSS 4 |
| 内容 | GitHub 即 CMS：内容存仓库 `content/*.json`，页面运行时动态读取 |
| 管理台 | 站内 `#/admin` 路由，通过 GitHub Contents API 在线发布内容 |
| 部署 | GitHub Pages，CI 自动构建（push main → 测试 f11-office → build → deploy） |

## 项目结构

```
├── Dockerfile                  # f11-office 多阶段镜像（Node 22 构建 → 生产依赖非 root 运行）
├── docker-compose.yml          # 一条命令自托管示例
├── index.html                  # Vite 入口
├── vite.config.js              # base=/vibe-coding-repo/，React + Tailwind 插件
├── src/
│   ├── main.jsx                # 应用挂载
│   ├── App.jsx                 # 主站：侧边导航 + 各 section 组件
│   ├── Admin.jsx               # 内容管理台（连接仓库 / 表单 CRUD / 一键发布）
│   └── index.css               # Tailwind + 设计 token（浅色卡片风）
├── content/
│   ├── modules.json            # 核心知识模块（卡片数据）
│   ├── projects.json           # 项目实战卡片
│   └── prompts.json            # Prompt 模板
├── projects/f11-office/        # 第一个接入项目的源码与 Colyseus 服务端
│   ├── config/scenes/          # 场景数据（v1 JSON）：office / office-2f / rooftop / showroom
│   ├── config/schema.md        # 空间配置 schema v1 契约与校验说明
│   ├── src/                    # Three.js 场景、导航、多人联机客户端
│   │   ├── layout.js           # 配置加载器 / 门面：校验 JSON 并派生旧具名导出
│   │   ├── interact.js         # 互动校验纯函数；物件数据来自场景 JSON
│   │   ├── zones.js            # 接待区、茶水间等新增区域的程序化几何
│   │   ├── sdk/createSpace.js  # 可嵌入核心：创建 / 事件 / 销毁 / 宿主命令（S2a/S2b）
│   │   └── ...
│   ├── embed.html              # iframe 宿主壳 + 同源示例（S2c，postMessage 协议）
│   ├── SDK.md                  # createSpace API、事件表与 iframe 协议
│   ├── DEPLOY.md               # Docker / 静态 + 独立 WS / HTTPS / 故障排查
│   ├── test/                   # node:test 布局、寻路与座位可达性测试
│   ├── server/                 # Express + Colyseus 房间服务
│   └── public/                 # 场景贴图
├── public/projects/f11-office/ # 上述项目的预构建产物（随根构建复制到 dist）
└── .github/workflows/deploy-pages.yml   # CI：构建并部署到 Pages
```

## 内容数据格式

### `content/modules.json`

```json
[
  {
    "icon": "✳",
    "title": "M1 · 认识 Vibe Coding",
    "summary": "一句话简介",
    "points": ["要点 1", "要点 2"],
    "output": "学完的产出物"
  }
]
```

### `content/projects.json`

```json
[
  {
    "title": "项目名",
    "color": "#e07a5f",
    "desc": "描述",
    "chips": ["标签1", "标签2"],
    "prep": ["要做的准备（可空数组）"],
    "href": "projects/f11-office/"
  }
]
```

> `href` 可选。填写后会在这张项目卡上显示「打开 Demo ↗」按钮，链接相对站点根目录（构建时会自动加上 base 路径）。

### `content/prompts.json`

```json
[
  { "title": "模板标题", "color": "#5fb87a", "prompt": "模板正文，【】为占位符" }
]
```

## 接入的第一个项目：f11-office

`projects/f11-office` 保存完整源码（Three.js 前端 + Express / Colyseus 服务端）。工作台上的入口在「06 项目实战」的第一张卡片：

<https://sky-blue-ai.github.io/vibe-coding-repo/projects/f11-office/>

**iframe 嵌入**：`projects/f11-office/embed.html` 是一个无需宿主构建工具的 postMessage 壳。
直接打开 <https://sky-blue-ai.github.io/vibe-coding-repo/projects/f11-office/embed.html>
即可看到同源宿主示例；最小接入片段、消息 / 命令 / 事件表与跨域注意事项见
[`projects/f11-office/SDK.md`](projects/f11-office/SDK.md) 的「iframe 嵌入（S2c）」。

**客户演示页**：<https://sky-blue-ai.github.io/vibe-coding-repo/projects/f11-office/demo.html>
把展厅嵌进 iframe，右侧实时显示 `join` / `interact` / `sceneChange` / `status`，
可一键换主题、复制同源 / 跨域接入代码，窄屏自动单列。约 10 行 JS 的最小宿主见
<https://sky-blue-ai.github.io/vibe-coding-repo/projects/f11-office/host-minimal.html>。
从零到嵌入的 15 分钟路径、配置字段、消息协议、部署与 FAQ 见
[`projects/f11-office/INTEGRATION.md`](projects/f11-office/INTEGRATION.md)。

### 本地启动（含多人联机）

```bash
cd projects/f11-office
npm ci
npm run dev
```

打开 <http://127.0.0.1:5173/>。`npm run dev` 用同一个 Node 进程同时启动 Vite（前端热更新）和 Colyseus 房间服务；多开几个浏览器标签即可互相看到角色。

### Docker 自托管（一条命令）

不依赖本机 Node，在仓库根目录：

```bash
docker compose up -d --build
```

页面 <http://localhost:3000/>，探针 `GET /health` 返回 200、在线人数、房间状态与 `configHash` / `buildVersion`。镜像用 Node 22 多阶段构建：Vite 产物 + 仅生产依赖，以非 root 的 `node` 用户运行。容器重启后房间状态清空，访客重新进入即可（不要求身份保持）。

环境变量：`PORT`（默认 3000）、`OFFICE_HOST`（默认 0.0.0.0）、`ALLOW_TELEPORT`（默认关闭；设为 `1` 时联机 SDK 的 `teleport()` 才可用，服务端仍校验目标可走）。静态托管 + 独立 WS 服务、HTTPS / `wss://`、CORS 边界与故障排查见 [`projects/f11-office/DEPLOY.md`](projects/f11-office/DEPLOY.md)。

右上角的区域快捷入口由当前场景的 `destinations` 动态生成（例如办公室的「去接待区 / 去茶水间」，展厅的「去 A 展位 / B 展位 / C 展位」）：点击后复用 A* 寻路把角色带到对应区域中心。导览条固定在左下时间面板上方，显示当前场景 `tour.waypoints` 的站点进度，「上一站 / 下一站」复用同一套寻路；移动端沿左侧堆叠，不遮挡右侧场景按钮、小地图或时间面板。

### 场景切换：办公室 / 2F / 天台 / 展厅

右上角的场景按钮完全由 `sceneOrder`（配置登记顺序）动态生成，当前是「办公室」「办公室 2F」「天台」「展厅」。四个场景各自拥有独立的布局、碰撞网格、座位、小地图包围盒与出生点；切换时会重建当前场景的几何体、寻路网格、座位与小地图。**切换会把角色重置到目标场景的出生点，不保留切换前的位置**（各场景是独立坐标空间，不做坐标映射）。天台有露台餐桌、遮阳伞、长椅、花箱、女儿墙栏杆与远景城市；2F 有水磨石大厅、玻璃会议室、休息区、茶水间与整面城市窗；展厅是 S3b 的纯 JSON 空间：4 个程序化展位（背板 / 台面 / 海报 / 聚光灯 / 展位座椅）、4 个聚光灯开关、4 个导览站点，品牌名与主色来自 `showroom.json` 的 `space.theme`。昼夜滑块/预设同样生效。

场景切换使用资源清单释放 GPU 资源：每次构建动态创建的角色、标签、城市实例与实例化 buffer 在离开场景时释放；办公室的 13 张 CanvasTexture（石材/木纹/织物/屏幕/地毯/挂画/软木板/挂钟）与地签纹理只创建一次并缓存，切换时不释放，因此切回办公室不会重新绘制或重传这些纹理。开发环境可运行 `npm run test:leak`（需要本机 Chrome）在真实 WebGL 上切换 5 次，断言存活纹理与 GL buffer 数不增长。

**C3 起多场景联机可用**：进入多人房间后场景按钮仍然可用。点击后客户端发送 `switch-scene`，服务端校验场景白名单、800ms 冷却与目标出生点，释放当前座位并把角色放到目标场景出生点，广播 `scene-changed`；客户端收到确认后才重建场景，等待期间按钮禁用并显示 loading，失败则保持原场景并提示原因。同一房间内不同场景的玩家互不可见，坐标 / 座位 / 互动状态都按 `sceneId` 隔离。完整协议见 `projects/f11-office/C3-MULTI-SCENE.md`。

### C4：楼层与电梯

1F 北墙与 2F 电梯厅各有一部电梯。走到电梯约 2m 内，光标会提示「乘电梯去 2F / 1F」，点击即切换楼层；距离过远会提示先走近。单机走本地场景切换，联机完全复用 C3 的 `switch-scene`（同样的冷却、出生点校验与 loading 输入冻结），服务端没有新增协议。小地图卡片右上角显示当前楼层徽标（1F / 2F / 天台），场景按钮栏也保留「2F」直达入口。2F 的座位、灯光（`sceneStates.get('office-2f').objects`）与互动广播按场景分组，与 1F / 天台互不影响。电梯的 2m 距离只是客户端体验约束（走近才有楼层提示），不是权限限制：场景按钮本身仍允许任意场景直达，真正的切换校验在服务端 `switch-scene`（白名单 / 冷却 / 出生点）。完整说明与验证脚本见 `projects/f11-office/C4-FLOORS.md`。

### B4：物件互动多人同步

办公室里的咖啡机、饮水机、灯开关、投影幕现在会在同房间实时同步。客户端点击后把 `interact` 消息发给服务端；灯 / 投影幕会先本地乐观应用，服务端拒绝时回滚，咖啡机 / 饮水机的短时动画则等服务端广播后再播放（广播也发给发起者），避免被拒绝时留下只有自己看得见的动画。服务端按**自己保存的角色 pose** 校验距离（pose 由客户端上报，服务端只校验数值与 `canWalk`，不校验速度 / 连续性，因此这是「按服务端保存的 pose 校验」，不是完整的移动权威）：

- `objectId` 必须在四个物件的白名单内，`action` 必须匹配（灯/投影幕是 `toggle`，咖啡机/饮水机是 `start`）；
- 角色与物件中心距离 ≤ 2.0m（与客户端本地判定共用 `src/interact.js` 的中心点）；
- 每客户端 1 秒最多 4 次，超限丢弃并回一条 `interact-result { accepted: false, reason: 'rate-limit' }`。

灯开/关与投影幕升/降写在房间 schema 的 `sceneStates` 里，按 `sceneId` 分组（如 `sceneStates.get('office').objects`），新玩家加入即拿到快照，刷新页面也会恢复；状态变更与咖啡机/饮水机的 pulse 事件只广播给同场景玩家。S1c 起状态表按配置物件 id 泛化（`{ lights, screen }`，2F 只有 `lights`，天台为空表），不再固定两个布尔字段。互动校验也只接受玩家当前场景的物件与坐标，天台玩家不会操作到办公室的灯。服务端拒绝时客户端用返回的该场景状态回滚乐观更新；单机模式（静态托管连不上服务）保持原行为：只在本地播放，不同步。

验证脚本（都会自己启服务、结束关闭）：

```bash
# 无浏览器：两个 Colyseus 客户端验证广播延迟、距离拒绝、限流、刷新快照
node scripts/check-interact-sync.mjs --port 5204

# 真实页面：两个 Chrome 标签验证 B 在 500ms 内看到、A 拒绝回滚、刷新恢复
node scripts/headless-interact.mjs --port 5204 --report /tmp/b4.json --screenshot /tmp/b4.png

# C3 多场景：办公室 / 天台两个客户端验证可见性、跨场景拒绝、座位释放与在线切换
node scripts/check-multi-scene.mjs --port 5213

# C3 浏览器端到端：真实页面点按钮切换，验证 loading、同场景互见、按场景状态与单机切换
node scripts/headless-multi-scene.mjs --port 5216 --report /tmp/c3.json --screenshot /tmp/c3
```

> 两个脚本都必须使用**固定且空闲的端口**（默认 5204）：启动前会先探测端口，若被别的 worktree 占用会直接报错退出，而不会误连到别人的服务；此时用 `--port` 换一个空闲端口即可。脚本不会碰 5173/5180。服务端单测里还覆盖了白名单、2m 边界、动作校验与滑动窗口限流的纯函数（`test/interact.test.js`）；`test/interact-view.test.js` 覆盖灯 / 投影幕的幂等 setter、场景重建后的状态恢复与「在线 pulse 不乐观播放」的本地表现决策。

### S1b：场景配置外置与配置哈希

各场景的区域 / 碰撞 / 座位 / 家具 / 互动物件 / 目的地 / 相机 / 小地图数据已经
从 `src/layout.js` 搬到 `config/scenes/`：

- `config/scenes/office.json`：1F（走廊主区域 + 接待区 + 茶水间）
- `config/scenes/office-2f.json`：2F（共享大厅 + 会议室 + 休息区 + 茶水间）
- `config/scenes/rooftop.json`：天台（甲板 + 观景 / 餐桌 / 入口定位区域）
- `config/scenes/showroom.json`：展厅（4 个展位 + 导览 + 聚光灯互动，`build: 'zones'`）

每份都是完整的 schema v1 空间配置（`schemaVersion: 1`），字段契约见
`config/schema.md`，加载时用 `src/config/validator.js` 校验；非法配置会在
`import` 阶段直接抛错，而不是带着半套坐标启动。`src/layout.js` 只负责加载、
校验并把 v1 的数组字段适配回现有运行时形状，然后继续导出
`scenes` / `sceneOrder` / `seatsById` / `desks` / `rooftopLayout` 等旧具名常量，
所以 `office.js` / `roof.js` / `floor2.js` / `zones.js` 的几何逻辑与视觉不变。
`src/interact.js` 的 `interactObjectsByScene` 同样从各场景的
`zones[].interactables` 派生，`validateInteract` / 限流器等纯函数保持不变；
`nextInteractState` 在 S1c 泛化为按 `objectId` toggle。

**新增空间 = 加 JSON + 登记 + 重建**：

1. 在 `config/scenes/` 新建一份通过 v1 校验的 JSON（或复制 `showroom.json` 改数据）；
2. 在 `src/layout.js` 的 `sceneSources` 加一行 import / 登记（顺序即 `sceneOrder`）；
3. `npm test && npm run build:site`，提交更新后的 `public/projects/f11-office/` 产物。

导航、服务端场景白名单、出生点 / 座位 / 互动状态、场景按钮与区域快捷入口都会
按 `sceneOrder` / `destinations` 自动生成。场景几何由 JSON 的
`build: 'office' | 'floor2' | 'roof' | 'zones'` 唯一决定；`build: 'zones'` 的
场景（如展厅）完全由 S3a 家具注册表 + `interactables` 驱动，**不需要改任何场景
代码**。只有需要全新几何构建器时才改 `src/sdk/createSpace.js` 的分发分支。

S3b 起每个场景 JSON 还可以带自己的 `space.theme`：切换场景时状态栏品牌名、
logo 文字与 `--f11-accent` 等 token 会同步切换（运行期 `setTheme()` 的局部
覆盖会继续叠加在场景主题之上），因此「换配置 = 新空间」也包含品牌观感。

**configHash + buildVersion**：`configHash` 是加载器对合并后的配置（只覆盖
`config/scenes/*.json` 的数据）做键排序 + FNV-1a 64 位稳定哈希得到的 16 位
十六进制指纹；`buildVersion` 取 `package.json` 的 `version`，只用于标识
**wire 结构**（Colyseus schema / 互动报文形状 / join 协议）是否兼容。部署新
代码时递增 version，哈希和代码版本一起决定客户端能否加入。**wire 结构变更
（例如 S1c 的 `objects` map）即使配置 JSON 没变也必须 bump `buildVersion`**，
否则旧版本号会通过闸门、却因读不到新字段而静默失同步。

注意：`buildVersion` **不校验渲染差异**。几何 / 材质 / 观感调整不会改变
wire 结构，不需要 bump version；这类改动只需重新构建并部署同一 commit 的
静态产物。反之，纯前端渲染改动不应依赖版本闸门来强制刷新。版本闸门要解决的
是「旧客户端读不懂新报文」，不是「像素必须一致」：

- 服务端持有 `configHash` / `buildVersion` 时，join **必须携带两者**。缺失返回
  `config-hash-required` / `build-version-required`；不一致返回
  `config-mismatch:client=…:server=…` / `build-mismatch:…`，直接拒绝入房。
- 客户端在 join 错误或初始 state 快照里发现任一不同，会停止联机并在状态栏
  显示「客户端/服务端版本不一致 · 场景配置 / 构建版本 …，请刷新页面或更新」，
  而不是静默用两套坐标 / 两套代码继续同步。
- `/health` 暴露 `{ ok, status, online, rooms, schemaVersion, configHash,
  buildVersion, scenes }`（S4a 起增加在线人数与房间状态）；集成脚本 / headless
  先从 `/health` 读取两个版本字段再 join（见 `scripts/server-version.mjs`）。

**config vs code 边界**（阶段 1，不把材质 / 装饰全部数据化）：

| 内容 | 来源 | 说明 |
| --- | --- | --- |
| 区域、碰撞、座位、家具、目的地、相机、`spawn` / `spawnYaw` | `config/scenes/*.json` | 新增纯数据场景只需加 JSON + 登记到 `sceneSources`。 |
| `space` 元数据（`id` / `label` / `defaultScene` / `theme`） | 配置 | 合并空间仍取第一份（office）；每个场景自己的 `space.theme` 在切换时生效（S3b）。 |
| `zones[].build` | 配置 | **必填**；多 builder 场景由它唯一决定具名几何来源，无缺省回退。 |
| `interactable.center` | 配置 | 距离校验与 builder 摆放的唯一来源：`office.js` / `floor2.js` 从配置 center 建组。 |
| `interactable.radius` | 配置（可选） | 缺省 2m；客户端 `aim()` 与服务端 `validateInteract()` 共用。电梯例外，固定 2m。 |
| `spawn` 与 `destinations.entry` | 配置 | 加载时断言 `spawn === entry.point`，不一致直接报错。 |
| 电梯网络（`elevators`） | 代码 | v1 尚无电梯坐标；目标场景与 label 由场景数据派生。 |
| 互动持久状态键与初始值 | 配置 | `interactables[].id` 即状态键；`kind: "state"` 的 `initial` 决定初始值（S1c）。 |
| builder 材质、灯光、装饰、程序化模型 | 代码 | 本阶段不数据化（视觉不变）。 |

服务端 `/health` 的 `configHash` / `buildVersion` 便于确认静态前端与房间服务
是否来自同一份配置和同一版代码。

> 阶段 1 仍保留在代码侧的字段：电梯网络（`elevators`，只有 id / label，没有
> 坐标，v1 schema 尚未覆盖）、以及各 builder 内部的材质 / 灯光 / 装饰细节。
> 灯的持久状态键自 S1c 起也来自配置（见下节）。

### S1c：互动状态泛化

服务端 `SceneState` 从固定的 `lightsOn` / `screenLowered` 改为按 `objectId`
索引的状态表（`objects: t.map('boolean')`，已用 `@colyseus/schema` 5.0.52
验证 `t.map('boolean')` 合法；0.18 的 `t.map(t.boolean())` 写法反而会抛错）。
配置里每个 `kind: "state"` 的互动物件对应一个键，`interactables[].initial`
声明初始值（灯 `true`、投影幕 `false`）；未声明默认 `false`。

- 服务端：`interact` 对当前场景的 state 物件做泛化 toggle，写 `sceneStates.
  get(sceneId).objects`；`interact-result` 失败时仍回带完整状态表供客户端回滚。
- 客户端：`sceneInteractStates[sceneId]` 是同一形状的表；视觉映射按 objectId
  注册（`lights` → 室内亮度 / 灯光，`screen` → 投影幕），未知状态物件只保存
  不报错。单机 / 联机、join 快照、带 `sceneId` 的广播与限流 / 距离校验保持
  原有行为；未在配置声明的物件 / 动作仍被 `unknown-object` /
  `invalid-action` 拒绝。
- 配置：新增展位 / 开关只需加 `interactables[]`（`kind: "state"` 可选
  `initial`），不用改 Colyseus schema 或服务端白名单。
- 合并：`mergeInteractState` 只接受当前场景配置声明过的键（防止伪造消息 / 旧客户端
  写入未知物件）；新增 state 物件必须**两端同时升级** config + 代码，旧客户端会静默
  忽略未知键，不报错但也不会显示该物件的状态。
- 兼容：调试命名空间保留 `lightsOn` / `screenLowered` 派生别名（**deprecated**），但只在
  场景真的声明了 `lights` / `screen` 键时输出——天台状态表为空，不再凭空派生
  `lightsOn:true` / `screenLowered:false`。headless 脚本已开始直接断言
  `interact.lights` / `interact.screen`；别名待脚本迁移完成后删除。
- wire 结构（Colyseus schema / `interact` 报文形状）变更时，即使配置 JSON 没变也必须
  bump `buildVersion`，否则旧 buildVersion 可能通过版本闸门却读不到新字段。
> `tour.waypoints` 会渲染成展厅左下角的导览条，`space.theme` 会驱动品牌徽标与主色（S3b）。

### 测试

```bash
npm test
```

用 `node:test` 校验布局数据契约、`canWalk`/A* 寻路、每个座位至少一条可到达的 approach、接待区/茶水间可达性，以及小地图/寻路网格覆盖所有区域地面。场景相关测试还会校验：天台出生点与目的地可达、天台每个座位可从入口寻路到达、两套碰撞/座位互不污染、切回办公室后的 `canWalk` 采样与切换前逐点一致。互动同步测试覆盖物件白名单、动作校验、2m 距离边界、状态 reducer 与每客户端 4 次/秒的滑动窗口限流。多场景测试（`test/multi-scene.test.js`）另外覆盖：场景白名单、两个场景各自 24 个出生点可走且不重叠、按场景座位仲裁与占用键隔离、按场景互动状态分组、切换冷却与 peers 过滤。`test/config-scenes.test.js` 断言三份场景 JSON 能通过加载器校验、登记顺序正确，以及 `configHash` 对键顺序稳定、对内容变化敏感；`test/config.test.js` 继续覆盖 schema v1 的非法 fixture 精确错误路径。`test/golden-data.test.js` 用 committed golden 锁定关键派生几何（floor / meeting / workArea / desks / conference / planters / rooftopLayout / floorTwoLayout / interactable center）与固定采样集的 `canWalk`；`test/version.test.js` 覆盖版本缺失 / 不一致 / 一致；`test/multiplayer-lifecycle.test.js` 断言版本不一致后 room listeners 归零且 destroy 只 leave 一次。

### 构建

- `npm run build` → `projects/f11-office/dist`（base 为 `/`，供本地 `npm run preview` 使用）
- `npm run preview` → <http://localhost:3000/>，同源静态页 + 联机服务
- `npm run build:site` → 输出到工作台 `public/projects/f11-office/`（base 为 `/vibe-coding-repo/projects/f11-office/`，供 GitHub Pages 使用）

> 工作台 CI 会安装并测试 f11-office，再执行 `build:site` 后用 `git diff --exit-code public/projects/f11-office` 校验产物是否最新；修改 f11-office 后需要手动执行 `build:site` 并提交产物，否则 CI 会失败。

### 联机服务地址

客户端默认连接同源服务。静态托管或前后端分开部署时，只能通过页面加载前设置全局变量来指定：

```html
<script>window.F11_OFFICE_SERVER = 'wss://office.example.com'</script>
```

把这段脚本放在 `projects/f11-office/index.html` 的 `<head>` 里（在入口 module 之前），或由部署平台注入。出于安全考虑，客户端**不读取 URL 参数**：`?server=` 会把访客昵称 POST 到任意地址，分享链接不应能改变联机服务地址。

### 部署取舍

GitHub Pages 只能托管静态文件，无法运行 Node/WebSocket 服务。因此线上页面默认进入单人模式（状态栏显示「单人模式 · 联机服务不可用」），3D 漫游、点击移动和坐下都可用。要在线联机，需要把 `projects/f11-office/server` 单独部署到支持 WebSocket 的平台（Render / Railway / Fly.io / Docker 等，Node 22 推荐），再用 `window.F11_OFFICE_SERVER` 指向该地址；`server/index.js` 也会托管同项目的 `dist/`，所以也可以把整个 f11-office 作为独立服务部署（见 `projects/f11-office/DEPLOY.md`）。

## 如何更新内容

### 方式一：在线管理台（推荐）

1. 打开站点 → 右上角「⚙ 管理内容」（或直接访问 `#/admin`）
2. 粘贴 GitHub Token（需 **Contents: Read and write** 权限，仅存浏览器 localStorage）
3. 表单创建 / 编辑 / 排序 / 删除 → 点「🚀 发布全部改动」
4. CI 自动构建部署，1–2 分钟生效

### 方式二：直接改 JSON

编辑 `content/*.json` 后提交到 `main` 分支，CI 自动发布。

## 本地开发

```bash
npm install       # 安装依赖
npm run dev       # 开发服务器（热更新）
npm run build     # 构建到 dist/
npm run preview   # 本地预览构建产物（base 路径 /vibe-coding-repo/）
```

> 注意：本地 `content/*.json` 即真实内容源；管理台发布的改动会直接提交到本仓库。

## 部署

GitHub Pages + GitHub Actions：

- 触发：push 到 `main` 或手动 `workflow_dispatch`
- 流程：`f11-office npm ci && npm test → build:site 校验产物 → 根 npm ci && npm run build → 部署 dist/`
- 每次发布对应一条 commit，出问题可回退（revert 即回滚站点）
- **wire 结构变更必须 bump `buildVersion`**：Colyseus schema / 互动报文形状改动时，递增
  `projects/f11-office/package.json` 的 version 并重新构建静态产物；`/health.buildVersion`
  会跟随，避免「新配置 + 旧 buildVersion」通过版本闸门却读不到新字段。
  纯几何 / 材质 / 观感等渲染差异不属于 wire 变更，不校验、无需 bump。

## 安全须知

- ⚠️ 任何 GitHub Token / API Key 都不要提交进仓库
- 管理台的 Token 只存在编辑者自己的浏览器里；用完可在管理台「断开」
- 建议使用 Fine-grained PAT 并只勾选本仓库的 `Contents: Read and write`

## License

MIT
