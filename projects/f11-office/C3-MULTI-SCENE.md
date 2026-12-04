# C3 备注：多场景联机协议

本文留给下一个 worker。C2 只实现了单机场景切换；以下是把「办公室 / 天台」扩展成
多人协议时需要处理的点。当前服务端是单房间 `office`，所有校验都写死办公室数据，
可直接沿用的数据源是 `src/layout.js` 的 `scenes` / `seatsIn` / `seatApproaches`
和 `src/navigation.js` 的 `sceneNavigations`。

## 现状（C2 的边界）

- Colyseus 只有一个房间 `office`，`Player` schema 没有 `sceneId`。
- `server/office-room.js` 的 `pose` / `sit` / `onJoin` 一律使用办公室的
  `canWalk`、`destinations.entry`、`seatsById` 与 `seatApproaches`。
- 客户端联机时禁用场景按钮；若在重连过程中处于天台，`onJoin` 会强制切回办公室。
- 座位 id 目前全局唯一（办公室与天台没有重名），但这是数据约定，不是服务端保证。

## 协议点

1. **场景身份**
   - `Player` schema 增加 `sceneId: t.string()`，房间状态可选地增加默认 `sceneId`。
   - 服务端用 `sceneOrder` 白名单校验；未知值拒绝或回落办公室。
   - 客户端渲染、peer 分组、座位仲裁都以 `player.sceneId` 为准。

2. **加入与出生点**
   - `onJoin` 按目标场景取 `scenes[sceneId].spawn`，并用
     `sceneNavigations[sceneId].canWalk` 校验 24 个候选出生点。
   - 需要决定房间模型：
     - **单房间 + sceneId（推荐先做）**：同一房间可同时容纳不同场景的玩家；
       座位表按场景分组，切换场景只改 `sceneId` 与坐标。
     - **每个场景一个房间**：`office` / `rooftop` 分开 matchmaking，隔离更简单，
       但跨场景见面/切换需要 `leave` + `join`，重连语义更复杂。
   - 若沿用「联机时不允许切换」，`sceneId` 也应在重连时恢复，避免玩家被静默传送。

3. **移动校验**
   - `pose` 用「玩家当前 sceneId 对应的 navigation」做 `canWalk(x, z)` 校验，
     不能只查办公室；同时拒绝在 `seatId` 非空时移动。
   - 坐标始终是场景本地坐标；不要在两个场景之间做世界坐标映射。

4. **座位**
   - `sit` 用 `seatsIn(scenes[sceneId].zones)` 查座位，并要求座位属于该场景。
   - `seatApproaches(seat)` 的候选点用该场景的 `canWalk` 过滤，距离校验也用该场景坐标。
   - 占用表建议按 `sceneId + ':' + seatId` 建键（或每场景一张 Map），
     即使座位 id 暂时全局唯一也不要依赖这一点。
   - `stand` / 断线释放时把玩家放回该场景的 approach，不能放到办公室坐标。

5. **peers 分组**
   - 服务端可以继续广播全部玩家，但客户端 `onPeers` 必须过滤
     `player.sceneId === 当前 sceneId`；小地图、座位占用、交互提示都只看同场景 peers。
   - 若服务端做分组推送，则玩家切换场景时要先离组、再加入目标场景组。
   - 切换场景的 peer 不要做位置阻尼插值（两套坐标不连续），应直接吸附到出生点。

6. **在线切换场景协议（如果要开放）**
   - 客户端消息：`switch-scene` `{ sceneId, request }`；仅在未坐下、未在过渡中时允许，
     并加冷却/速率限制。
   - 服务端校验：`sceneId` 在白名单内、目标场景出生点 `canWalk`、玩家未占用座位；
     清除 `seatId`，写入目标场景出生点与朝向，更新 `sceneId`。
   - 服务端广播：`scene-changed` `{ sessionId, sceneId, request, x, z, heading }`；
     发起者用它作为 ack，其他客户端据此重建/增删 peer。
   - 客户端收到自己的 `scene-changed` 时调用现有 `loadScene(sceneId)`，并把
     `position` 设为服务端返回的出生点；收到别人的时只更新 peer 的 sceneId 与坐标。
   - 切换失败：返回 `scene-changed` 的失败结果或独立 `scene-error`，客户端保持原场景。
   - 当前 UI 的「联机中暂不支持切换场景」可以保留到协议完成后再移除。

7. **重连**
   - 记录玩家最后所在场景与坐标；重连成功时若场景仍存在则恢复，
     否则回办公室出生点。`onJoin` 里不要再无条件 `loadScene('office')`。
   - 房间重建/服务重启后默认办公室，并清理旧 `occupied` / `approaches`。

8. **安全**
   - 现有 `pose` 已做有限数值与 `canWalk` 校验；多场景后要把同样的校验应用到
     玩家当前场景，避免用办公室坐标穿过天台栏杆。
   - `sit`/`stand` 要校验座位归属与占用者；不要让客户端用别人的 seatId 释放座位。
   - 建议对 `switch-scene`、`pose`、`sit` 加最小间隔，降低刷协议成本。

9. **测试建议**
   - 服务端单测：每个场景的出生点/座位/approach 都通过对应 `sceneNavigations` 校验。
   - 集成：两个客户端分别处于办公室与天台，互不可见但都收到正确状态；
     一个客户端切换后另一个客户端在 1 帧内移除/吸附 peer。
   - 重连：天台断线重连后仍在天台；房间重启后回到办公室且座位表为空。

10. **B4 互动同步的增量（审查补充）**
    - **sceneId 进 join / state**：`onJoin` 接受 `{ name, sceneId }`，用 `sceneOrder` 白名单校验，
      未知值回落办公室；`Player` schema 写入 `sceneId`。客户端 join 时带上当前场景。
    - **按场景的物件表 / 中心点**：`src/interact.js` 的 `interactObjects` 目前只包含办公室四个物件。
      多场景时应按 `sceneId` 分组（如 `interactObjectsByScene[sceneId]`），
      `validateInteract` 接收场景参数，服务端用玩家当前 `sceneId` 取表；
      天台新增互动物件时必须使用天台本地坐标的中心点，不能复用办公室数据。
    - **座位 / canWalk 按场景**：`pose` / `sit` / `stand` 必须使用玩家当前场景的
      `sceneNavigations[sceneId]` 与 `seatsIn(scenes[sceneId].zones)`，
      不能继续写死办公室的 `canWalk`、`seatsById`、`seatApproaches`。
    - **lightsOn / screenLowered 按场景分组**：现在 `OfficeState` 里是房间级单值；
      多场景下应改为按场景保存（如 `sceneStates: t.map(SceneState)`，键为 `sceneId`，
      值含 `lightsOn` / `screenLowered`）。新玩家只拿自己场景的快照，
      状态变更只广播给同场景玩家。
    - **interactState 按场景保存**：客户端也要按 `sceneId` 缓存互动状态；
      `loadScene` 从目标场景的状态恢复，而不是把办公室的灯 / 投影幕状态带到天台。
      场景重建的恢复必须用幂等 setter（现有 `syncSceneInteractState` / `setLights` / `setLowered`），
      不能靠 `toggle` 猜测新旧状态。
    - **pulse 带 sceneId**：咖啡机 / 饮水机的 `interact` 广播增加 `sceneId`，
      客户端只播放与自己当前场景一致的事件（或由服务端只推给同场景）；
      联机时 pulse 仍应由服务端广播触发，不要在本地乐观播放。
    - **peers 按场景过滤**：除了小地图 / 座位占用 / 互动提示，互动广播也要按场景过滤，
      避免天台玩家看到办公室的咖啡动画或灯状态。
    - **在线切换的服务端拒绝**：`switch-scene` 要校验目标场景出生点可走、玩家未占用座位、
      不在过渡中并有冷却；被拒时返回明确 reason（未知场景 / 目标不可走 / 座位未释放 / 太频繁），
      客户端保持原场景并提示。`interact` 消息还要校验「玩家 sceneId 与 objectId 所属场景一致」，
      防止用办公室坐标操作天台物件。