# C3：多场景联机协议（已实现）

同一 Colyseus 房间 `office` 内按 `sceneId` 隔离玩家：同场景互见、可坐下、互动同步；
跨场景互不可见，坐标 / 座位 / 互动状态互不串。单机模式仍完全本地切换。

> C4 追加：`sceneOrder` 现在是 `['office', 'office-2f', 'rooftop', 'showroom']`，
> 2F / 天台 / 展厅都完全复用本文的 `switch-scene` 协议（含冷却与出生点校验），
> 服务端不需要新消息。楼层数据 / 电梯客户端逻辑见 [C4-FLOORS.md](./C4-FLOORS.md)，
> S3b 展厅配置见 [README 的「新增空间」](../../README.md#s1b场景配置外置与配置哈希)。

## 改动文件

- 服务端：`server/office-room.js`
- 客户端：`src/multiplayer.js`、`src/main.js`、`src/interact.js`、`src/layout.js`
- 共享纯逻辑：`src/roomRules.js`（出生点、座位仲裁、场景校验，服务端与测试共用）
- 测试与验证：`test/multi-scene.test.js`、`scripts/check-multi-scene.mjs`
- UI：`src/style.css`（切换中的 loading 态）

## 数据模型

### Player schema

```text
number, name, sceneId, x, z, heading, seatId
```

- `sceneId` 为玩家当前场景；坐标始终是场景本地坐标，不做跨场景世界坐标映射。
- `join` options：`{ name, sceneId, configHash, buildVersion }`。`sceneId` 用
  `sceneOrder` 白名单校验，未知值回落 `office`；`configHash` / `buildVersion`
  必须与 `/health` 暴露的服务端值一致，缺失或不同会被拒绝（详见 README 的
  S1b 一节）。

### 房间状态

```text
players: Map<sessionId, Player>
sceneStates: Map<sceneId, { objects: Map<objectId, boolean> }>
```

- 每个场景一份互动状态表，键是该场景配置里 `kind: "state"` 的物件 id
  （当前办公室 `lights` / `screen`，2F `lights`，天台没有 state 物件）。
- 初始值来自 `interactables[].initial`：灯 `true`、投影幕 `false`；未声明时默认 `false`。
- 新玩家加入时随 schema 快照拿到全部场景状态，客户端只读取 `sceneStates.get(当前场景).objects`。
- `maxClients = 24` 保持全局上限；出生位置按各自场景计算。

## 服务端规则

### pose / sit / stand

- `pose`：用玩家当前 `sceneId` 的 `sceneNavigations[sceneId].canWalk` 校验；
  坐姿时拒绝移动。跨场景坐标（在另一个场景可走、在当前场景不可走）会被拒绝。
- `sit`：用 `seatsIn(scenes[sceneId].zones)` 查座位，座位必须属于当前场景；
  approach 过滤与 0.4m 距离校验都用当前场景坐标。
- 占用表键为 `sceneId + ':' + seatId`，即使两个场景出现同名座位也不会串。
- `stand` / 断线释放：放回坐下前的场景本地坐标；场景切换时自动释放旧座位。

### switch-scene

客户端消息：

```text
switch-scene { sceneId, request }
```

服务端依次校验：

1. `sceneId` 在 `sceneOrder` 白名单内 → 否则 `unknown-scene`；
2. 目标场景与当前场景不同 → 否则 `same-scene`；
3. 距上次「有效目标」尝试 ≥ 800ms → 否则 `too-frequent`；
   有效目标 = 白名单通过且与当前场景不同。`unknown-scene` / `same-scene` 是廉价拒绝，
   不占冷却；其余尝试无论随后出生点是否成功都记账，避免 `scene-unwalkable`
   被反复触发时重复扫描候选点；
4. 目标场景有可走、未被同场景玩家占用的出生点 → 否则 `scene-unwalkable`。

通过后：释放当前场景座位 → 选择目标场景出生点（与同场景玩家保持 ≥ 0.54m）→
写入 `sceneId` / 坐标 / `spawnYaw` → 广播。

出生候选耗尽时 `spawnFor` 返回 `null`，不再回退到可能不可走 / 已被占用的
`scene.spawn`；`onJoin` 使用 `resolveSpawnFor`，失败则拒绝 join（附带 reason）。

广播（成功，发给所有客户端）：

```text
scene-changed {
  sessionId, request, ok: true, sceneId, x, z, heading
}
```

失败只回给发起者：

```text
scene-changed {
  sessionId, request, ok: false, reason, sceneId: 当前场景
}
```

客户端收到自己的成功 ack 后调用 `loadScene(sceneId)`，并把位置设为服务端返回的出生点；
失败时保持原场景并提示 reason。其他客户端的 `scene-changed` 只用于立即刷新 peers。

### interact

- 物件表按场景分组：`interactObjectsByScene.office`（咖啡机、饮水机、灯、投影幕）、
  `interactObjectsByScene.rooftop`（当前为空）。`validateInteract` 接收 `sceneId`。
- 校验顺序：场景物件白名单 → 动作 → 坐标 → 距离。天台玩家操作办公室物件会得到
  `unknown-object`，不能用办公室坐标操作天台。
- `kind: "state"` 的物件翻转该场景状态表里的对应键
  （`state = { [objectId]: boolean }`），只广播给同场景玩家。
- 咖啡机 / 饮水机 pulse 事件携带 `sceneId`，同样只推给同场景。
- 状态表是泛化的：新增展位 / 开关只需在配置声明 `interactable`，不需要改
  schema、广播格式或服务端白名单；未在配置声明的物件 / 动作仍返回
  `unknown-object` / `invalid-action`。

### seat / interact 结果

`seat-result` / `interact-result` 都带 `sceneId`；客户端忽略非当前场景的迟到结果。

## 客户端规则

- 联机时场景按钮启用：点击发 `switch-scene`，等待 ack 期间全部禁用并显示 loading；
  成功后才 `loadScene`，失败提示并保持原场景。
- loading 窗口内冻结所有本地输入：区域快捷入口禁用，canvas 点击寻路 / 座位、
  键盘移动、物件互动都不生效；同时清空路线与按键，避免在旧场景乐观移动后
  被服务端出生点快照拉回。门控策略见 `src/sceneTransition.js`。
- `peers` 按 `sceneId === 当前场景` 过滤；小地图只画同场景玩家；跨场景切换的 peer
  直接吸附到服务端位置，不做坐标阻尼插值。
- `interactState` 按场景缓存（`sceneInteractStates`）；`applyInteractState` 只作用于
  当前场景，非当前场景只写缓存。切换场景后由 schema 快照覆盖。
- 场景重建仍用幂等 setter（`syncSceneInteractState` / `setLights` / `setLowered`），
  不靠 toggle 猜测新旧状态。
- 单机模式：场景按钮直接本地 `loadScene`，互动仍只影响本地，行为与 C2 一致。
- 断线重连维持现状：新 session；join 时携带当前本地场景，避免被静默拉回办公室。

## 验证

```sh
cd projects/f11-office
npm test                                  # 56 项纯逻辑测试（含 C4 楼层）
node scripts/check-multi-scene.mjs --port 5213     # 含 2F 楼层阶段
node scripts/headless-multi-scene.mjs --port 5216 --report /tmp/c3.json --screenshot /tmp/c3
node scripts/headless-floors.mjs --port 5214 --report /tmp/c4.json --screenshot /tmp/c4
node scripts/check-interact-sync.mjs --port 5214   # B4 回归
npm run build:site
cd ../.. && npm run build
```

`check-multi-scene.mjs` 输出覆盖：两客户端分别处于办公室 / 天台时的按场景可见性、
跨场景 pose / sit 拒绝、办公室灯状态不影响天台、A 在线切到天台后的出生点与互见、
A 原座位释放（C 坐下验证）、天台座位仲裁、非法场景 / 重复场景 / 冷却拒绝。

`headless-multi-scene.mjs` 用真实 Chrome 页面验证 UI：点击场景按钮瞬间按钮禁用并显示
loading，同时区域快捷入口禁用、互动与寻路输入被 gate（同步读取，ack 尚未到达）；
B 切到天台后 A/B peers 都归零；A 关办公室灯不影响天台；A 切到天台后双方
peers 恢复为 1、天台灯仍为默认打开；B 切回办公室后从服务端快照恢复「灯已关」；
单机页仍为本地切换、无 loading / 联机提示。

`check-multi-scene.mjs` 不依赖 Chrome，已加入 CI（`deploy-pages.yml`）作为
`npm test` 与 `build:site` 之间的协议回归；浏览器检查仍需按上面的命令手工运行。

## 已知边界

- 服务端仍广播全部玩家（房间上限 24 人），由客户端按 `sceneId` 过滤；不是分组推送。
  24 人量级下全量玩家表 + 客户端过滤是可接受的，暂不为分场景广播增加复杂度。
- 断线重连仍是新 session（不扩展身份保持 / 座位恢复）。
- 天台暂无互动物件；`sceneStates.rooftop.objects` 是空表，供后续物件接入。
- 楼层（C4）已实现：2F 有自己的 `sceneStates['office-2f']` 与座位表，电梯切换复用
  `switch-scene`；仍不支持账号持久化、聊天、白板 / 语音。