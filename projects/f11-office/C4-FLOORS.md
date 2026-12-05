# C4：楼层与电梯（已实现）

同一栋楼的 1F 与 2F 是两个独立场景（`office` / `office-2f`），通过电梯互通；
天台仍是第三场景。联机时电梯完全复用 C3 的 `switch-scene` 协议（白名单 /
冷却 / 出生点校验 / 输入 gating），单机时复用本地 `loadScene`。

## 场景数据

- `src/layout.js` 新增 `floorTwoZones`（主区域 + 会议室 / 休息区 / 茶水间三个
  interior 子区域）、`floorTwoDestinations`、`floorTwoLayout` 与 `elevators`。
- `sceneOrder = ['office', 'office-2f', 'rooftop', 'showroom']`；`scenes['office-2f']` 带自己的
  `floorLabel: '2F'`、`mapTitle`、小地图包围盒、出生点 `[4.8, 3.2]` 与 `spawnYaw`。
- 寻路 / 座位 / 出生 / 小地图 / 服务端校验全部由既有数据驱动自动生成：
  `navigation.js` 按 `sceneOrder` 构建 `sceneNavigations['office-2f']`；
  `roomRules.js` 的 `spawnFor` / `seatRequest` / `canWalkInScene` 只看场景 id；
  `office-room.js` 的 `sceneStates` 与 `switch-scene` 也按 `sceneOrder` 自动覆盖 2F，
  服务端没有新增消息或特判。
- 2F 几何由新文件 `src/floor2.js` 构建：水磨石地面、鼠尾草绿墙面、玻璃会议室、
  休息区沙发 / 茶几、茶水间吧台 / 高脚凳、南 / 东整面窗与近景城市；材质 / 几何 /
  纹理通过 `floor2Shared` 跨切换复用。

## 电梯

- 1F 电梯在 `office.js` 的 `elevatorHall()`（贴北墙原电梯门位置 x=5.5）；
  2F 电梯在 `floor2.js` 的 `elevator()`（x=6.2）。两者都是独立射线目标
  （`userData.interact = 'elevator'`），不并入 `decor`，避免遮挡射线误伤。
- 点击电梯时 `main.js` 的 `activate('elevator')` 走 `rideElevator()`：
  1. 用几何中心做 2m 距离检查（与 `aim()` 的点击判定同一份数据）；
  2. 目标来自 `elevators[sceneId]`（1F → 2F，2F → 1F）；
  3. 调用与场景按钮相同的 `requestSceneSwitch(target)`：
     单机 `loadScene`，联机 `network.switchScene` 并等待 ack。
- loading 窗口沿用 C3 的 `localInputBlocked`：按钮禁用、区域入口 / 寻路 / 座位 /
  互动全部冻结，ack 后按服务端出生点重建。
- 悬停提示：鼠标指向电梯时 canvas 加 `can-elevator` 光标类，画面底部显示
  「乘电梯去 2F / 1F」，仅在 2m 内出现。距离外点击仍由 `aim()` 返回
  `near: false` 的电梯命中，交给 `rideElevator()` 提示「电梯 · 请走近一些」，
  不会落到地面寻路。
- 楼层指示：小地图卡片右上角 `#floor-badge` 显示 1F / 2F / 天台；地图标题也随
  场景切换（`scenes[id].mapTitle`）。
- 场景按钮栏增加「2F」按钮；办公室 / 天台按钮保持原样，楼层主要入口仍是电梯。

## 联机一致性

- 玩家 schema / `scene-changed` / `scenePlayers` 过滤没有变化；2F 与 1F / 天台
  互不可见，跨楼层 pose / sit 被服务端拒绝（`canWalkInScene` / `seatsIn(scene)`）。
- `sceneStates['office-2f']` 与其它场景独立；2F 灯开关中心在 `interact.js` 的
  `interactObjectsByScene['office-2f'].lights`，服务端按玩家所在场景校验并只广播
  给同场景玩家。
- 电梯切换后释放旧楼层座位；同场景 peers、座位、灯状态分别按 `sceneId` 分组。

## 验证

```sh
cd projects/f11-office
npm test                                          # 56 项纯逻辑测试
node scripts/check-multi-scene.mjs --port 5213    # 含 2F 楼层阶段
node scripts/headless-multi-scene.mjs --port 5216 # C3 浏览器回归
node scripts/headless-floors.mjs --port 5214 --report /tmp/c4.json --screenshot /tmp/c4
npm run build:site
cd ../.. && npm run build
```

`test/floor2.test.js` 覆盖：场景登记与电梯目标、2F 出生点 / 五个目的地 / 14 个座位
可达、1F/2F 碰撞隔离点、跨楼层座位拒绝、2F 灯状态按场景隔离、电梯切换复用 C3
准入规则。

`scripts/check-multi-scene.mjs` 追加 2F 阶段：D 加入 2F 后与 1F / 天台隔离；
跨楼层 pose / sit 被拒；2F 座位可坐；2F 灯不改变 1F；C 从 1F 用 `switch-scene`
上行到 2F（原 1F 座位释放，新客户端 E 能坐下）、冷却后下行回 1F；最终可见性
1F C+E、2F D、天台 A+B。

`scripts/headless-floors.mjs` 用真实 Chrome 验证：1F 徽标与电梯悬停提示；
>2m 点击不切换；走近后联机乘电梯进入 loading / ack；A 到 2F 后与 B 隔离，
B 点「2F」上来后互见；2F 灯只影响 2F；2F 电梯下行；单机页点「2F」/电梯均为
本地切换、无 loading。截图输出 `1f-elevator / 2f / 2f-elevator / solo-2f`。

## 已知边界

- 电梯从 1F 只到 2F、2F 只到 1F；天台不在电梯网络里，仍用场景按钮进入。
- 场景按钮仍允许任意场景直达（包括天台 ↔ 2F）；服务端没有「只能相邻楼层」的
  约束。电梯的 2m 距离是客户端体验约束，不是权限限制；真正的切换校验在服务端
  `switch-scene`（场景白名单 / 冷却 / 出生点校验）。
- 2F 的灯开关只装在会议室隔断的走廊一侧；会议室内部不能直接操作。
- 不做账号持久化、聊天、白板 / 语音。