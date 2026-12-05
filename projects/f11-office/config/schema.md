# 空间配置 schema v1

一个「空间」（一栋楼、一个办公室、一个天台）的 JSON 契约。v1 描述空间中
有哪些场景、每个场景的区域 / 碰撞 / 座位 / 家具 / 互动物件、场景级目的地、
导览路线与品牌主题。

- 版本：`schemaVersion: 1`
- 校验器：[`src/config/validator.js`](../src/config/validator.js)（零依赖）
- 示例：[`config/examples/minimal.json`](examples/minimal.json)、
  [`config/examples/complete.json`](examples/complete.json)、
  [`config/examples/furniture-gallery.json`](examples/furniture-gallery.json)
  （S3a：一个 zone 用纯 JSON 摆出全部 17 种家具）
- 测试：`npm test`（`test/config.test.js`）

> 正式场景数据已经外置到 `config/scenes/*.json`，由 `src/layout.js` 加载并
> 校验，builder / 服务端 / 测试都通过它读取。v1 已包含 office / office-2f /
> rooftop 所需字段，以及 S3b 导览所需的 `tour.waypoints`。

## 0. 相对首版草稿补齐的字段

这些字段现在都在 v1 内，且 `complete.json` 会实际使用它们：

| 现有 `layout.js` / 运行时概念 | v1 字段 |
| --- | --- |
| `zones[].areas`（装饰地面 / 状态栏定位多边形） | `zones[].areas[]` |
| `zones[].mapFurniture`（小地图家具矩形） | `zones[].mapFurniture[]` |
| `scenes[].destinations`（一个场景多个命名目的地） | `scenes[].destinations[]` |
| `scenes[].floorLabel` / `mapTitle`（1F/2F/天台徽标与小地图标题） | 同名字段 |
| `zones[].build`（office / zones / roof / floor2） | `zones[].build`（必填，多 builder 场景的显式来源） |
| 桌子 / 椅子 / 阳伞 / 花盆 / 长椅 / 展架等 | `zones[].furniture[].kind` 扩展白名单 |
| S3b 导览站点 | `scenes[].tour.waypoints[]` |
| `defaultYaw` / `fixedPitch` / `eyeHeight` / `followDistance` | `scenes[].camera.follow` |
| logo 图片 / 字体 / 材质色 | `theme.brand.logoImage` / `theme.brand.logoUrl` / `theme.brand.fontFamily` / `theme.materials` |
| S1c 持久状态初始值（灯默认打开 / 投影幕默认升起） | `zones[].interactables[].initial` |

## 1. 最小可用配置

把下面的 JSON 保存成任意文件，即可描述一个只有一个场景、一个区域的空间：

```json
{
  "schemaVersion": 1,
  "space": {
    "id": "minimal-space",
    "label": "最小空间",
    "defaultScene": "lobby",
    "theme": {
      "brand": {
        "name": "Vibe Coding",
        "logoText": "VC"
      },
      "palette": {
        "accent": "#c58a5a",
        "background": "#eef3ed",
        "surface": "#f7f4ec",
        "text": "#24302f"
      }
    }
  },
  "scenes": [
    {
      "id": "lobby",
      "label": "大厅",
      "spawn": [0, 0],
      "spawnYaw": 0,
      "build": "zones",
      "camera": {
        "floor": [[-4, -3], [4, -3], [4, 3], [-4, 3]],
        "overview": {
          "target": [0, 0, 0],
          "position": [0, 14, 8]
        }
      },
      "destinations": [
        { "id": "entry", "point": [0, 0], "label": "大厅入口" }
      ],
      "zones": [
        {
          "id": "lobby",
          "label": "大厅",
          "boundary": "exterior",
          "floor": [[-4, -3], [4, -3], [4, 3], [-4, 3]],
          "walls": [
            [[-4, -3], [4, -3]],
            [[4, -3], [4, 3]],
            [[4, 3], [-4, 3]],
            [[-4, 3], [-4, -3]]
          ],
          "areas": [],
          "obstacles": [
            { "id": "counter", "x": 2, "z": -2, "width": 1, "depth": 0.5 }
          ],
          "seats": [
            {
              "id": "seat-1",
              "x": 0,
              "z": 1,
              "facing": 1,
              "label": "长椅",
              "height": 0.5,
              "style": "bench"
            }
          ],
          "furniture": [
            { "kind": "counter", "x": 2, "z": -2, "width": 1, "depth": 0.5, "height": 1 }
          ],
          "labels": [
            { "text": "大厅", "x": 0, "z": 2, "width": 2, "color": "#f3e7d2" }
          ],
          "interactables": [
            {
              "id": "lights",
              "kind": "state",
              "label": "灯开关",
              "center": [3.5, 2.5],
              "actions": ["toggle"],
              "radius": 2
            }
          ],
          "map": { "fill": "#e5e6d8", "stroke": "#9eb2a4" },
          "mapFurniture": [],
          "destination": { "point": [0, 0], "label": "大厅入口" }
        }
      ]
    }
  ]
}
```

### 消费方式

```js
import { validateSpace, formatErrors } from './src/config/validator.js';

const result = validateSpace(config);
if (!result.ok) {
  console.error(formatErrors(result.errors));
  // scenes[0].spawn: must be inside at least one zone floor polygon of this scene
}
```

`validateSpace` 返回：

```js
{ ok: true, errors: [] }
// 或
{ ok: false, errors: [{ path: 'scenes[0].zones[0].seats[0].id', message: '...' }] }
```

`path` 是字段的精确位置，数组用下标表示；根节点（配置本身不是对象）记为 `$`。

## 2. 通用类型

| 类型 | 定义 |
| --- | --- |
| `id` | 字符串，匹配 `^[a-z0-9][a-z0-9_-]*$`；小写字母或数字开头，只含小写字母、数字、`_`、`-`。 |
| `point` | `[x, z]`，恰好 2 个有限数；平面坐标，单位米。 |
| `vector3` | `[x, y, z]`，恰好 3 个有限数。 |
| `polygon` | `point` 数组，至少 3 个点，鞋带公式面积必须大于 0。相邻重复顶点会报错；**显式闭合环**（最后一个点等于第一个点）合法，判定时忽略零长度边。v1 不检查自相交。 |
| `wallSegment` | `[point, point]`，恰好 2 个点，且两点不重合（长度 > 0）。 |
| `hexColor` | 6 位十六进制颜色，`#RRGGBB`，例如 `#c58a5a`。 |
| `nullableHexColor` | `hexColor` 或显式 `null`；用于 `areas[].fill`，`null` 表示只作为定位区域、不绘制色块。 |
| `nonEmptyString` | 非空字符串；只含空白的字符串视为空。 |
| `safeUrl` | 长度 1..2048 的字符串。只接受 `http(s)` 绝对地址或相对路径（以 `/` 开头，或由 `[\w.-]+` 段组成）；拒绝控制字符 / 空白 / 引号 / 尖括号 / 反引号 / 反斜杠、协议相对地址 `//host`、非 http(s) scheme（`javascript:` / `data:` 等）以及 `.` / `..` 路径段。运行时 `theme.js` 使用同一份 `src/safeUrl.js` 规则。 |
| `finiteNumber` | JS `number` 且 `Number.isFinite()` 为真；`NaN`、`Infinity`、数字字符串都不接受。 |

数组字段：`scenes` 至少 1 项，每个 `zones` 至少 1 项，每个
`scenes[].destinations` 至少 1 项；`tour.waypoints` 在提供 `tour` 时至少 1 项。
其余数组字段必须存在，但可以为空数组 `[]`。

## 3. 字段表

除特别标注「可选」外，所有列出的字段都是必填。未知字段一律报错，路径指向
多余字段本身（例如 `scenes[0].zones[0].seats[0].colour`）。

### 3.1 根对象

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `schemaVersion` | integer | 是 | 本版本只接受 `1`。缺失、非整数或其它整数会返回可操作错误。 |
| `space` | object | 是 | 空间元数据，见 3.2。 |
| `scenes` | array\<scene\> | 是 | 至少 1 个场景，见 3.4。 |

### 3.2 `space`

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `id` | `id` | 是 | 空间唯一标识。 |
| `label` | `nonEmptyString` | 是 | 展示名称。 |
| `defaultScene` | `id` | 是 | 默认场景。先按 `id` 语法校验，再检查必须等于 `scenes[]` 中某个 `id`；非法 id 只报 id 错误，不额外报引用错误。 |
| `theme` | object | 是 | 品牌与配色，见 3.3。 |

### 3.3 `space.theme`

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `brand` | object | 是 | 品牌信息。 |
| `brand.name` | `nonEmptyString` | 是 | 品牌名。 |
| `brand.logoText` | `nonEmptyString` | 是 | Logo 文字（短文本）。 |
| `brand.logoImage` | `nonEmptyString` | 可选 | Logo 图片路径 / URL；旧字段，当前 UI 不消费。 |
| `brand.logoUrl` | `safeUrl` | 可选 | Logo 图片路径；规则见类型表的 `safeUrl`（最多 2048 字符，拒绝 `javascript:` / `data:` 与 `..` 段）。S3a 用它渲染 UI 品牌徽标。 |
| `brand.fontFamily` | `nonEmptyString` | 可选 | 品牌字体名或字体栈；当前只作为配置保留，不拼进 CSS。 |
| `palette` | object | 是 | `{ accent, background, surface, text }`。 |
| `palette.accent` | `hexColor` | 是 | 强调色。 |
| `palette.background` | `hexColor` | 是 | 背景色。 |
| `palette.surface` | `hexColor` | 是 | 卡片 / 表面色。 |
| `palette.text` | `hexColor` | 是 | 正文色。 |
| `materials` | object | 可选 | 自由命名的材质色板，键必须匹配 `id`，值为 `hexColor`。当前只作为配置保留。 |

S3a 起 `brand.name` / `brand.logoText` / `brand.logoUrl` 与 `palette.*` 会在
运行时被消费：palette 写成 `--f11-*` CSS 变量（UI 卡片、强调色、正文色），
accent 同时驱动 LED、展位灯带、kiosk 屏、角色光环与寻路指示色。宿主可通过
`space.setTheme(patch)` 局部更新 token，无需刷新页面。

覆盖边界：`palette` 只覆盖 **UI 界面**（入口按钮、状态栏、按钮、卡片、徽标、
时间面板、场景提示、电梯提示、房间状态、小地图标题等）与 `accent` 材质；
**不覆盖** 3D 表面颜色（地板 / 墙面 / 家具本体由 `theme.materials` 与 builder
控制），也不覆盖成功 / 警告 / 错误、联机在线状态等其余语义状态色。

### 3.4 `scenes[]`

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `id` | `id` | 是 | 场景 id，在根 `scenes[]` 中唯一。 |
| `label` | `nonEmptyString` | 是 | 场景展示名。 |
| `floorLabel` | `nonEmptyString` | 可选 | 楼层徽标，例如 `1F` / `2F` / `天台`。 |
| `mapTitle` | `nonEmptyString` | 可选 | 小地图标题，例如 `楼层小地图`。 |
| `spawn` | `point` | 是 | 默认出生点；必须落在本场景至少一个 `zones[].floor` 多边形内（含边线）。若 `destinations[]` 含 `entry`，加载器要求 `spawn` 与 `entry.point` 完全一致。 |
| `spawnYaw` | `finiteNumber` | 是 | 出生朝向，单位弧度；消费方按需归一化。 |
| `build` | enum | 是 | 场景默认几何构建器：`office` / `zones` / `roof` / `floor2`。未知值报错。 |
| `camera` | object | 是 | 相机参数，见 3.5。 |
| `destinations` | array\<destination\> | 是 | 场景级命名目的地，至少 1 个，见 3.6。 |
| `tour` | object | 可选 | S3b 导览路线，见 3.7。 |
| `zones` | array\<zone\> | 是 | 至少 1 个区域，见 3.8。 |

### 3.5 `scenes[].camera`

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `floor` | `polygon` | 是 | 相机 / 小地图使用的地面轮廓。 |
| `overview.target` | `vector3` | 是 | 俯视相机的注视点。 |
| `overview.position` | `vector3` | 是 | 俯视相机的位置。 |
| `follow` | object | 可选 | 跟随相机默认参数；见下表。 |

`camera.follow` 的所有子字段都可选；缺省值由消费方决定（当前实现沿用
`spawnYaw`、pitch `-0.25`、eyeHeight `1.65`、followDistance `2.5`）：

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `yaw` | `finiteNumber` | 可选 | 默认水平朝向，单位弧度。 |
| `pitch` | `finiteNumber` | 可选 | 默认俯仰角，单位弧度。 |
| `eyeHeight` | `finiteNumber` | 可选 | 眼睛高度，必须 > 0。 |
| `followDistance` | `finiteNumber` | 可选 | 跟随距离，必须 > 0。 |

### 3.6 `scenes[].destinations[]`

场景级目的地取代了「每个 zone 必须有一个 destination」的旧约束；一个场景可以
同时声明入口、工位、会议室、观景台等多个命名点。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `id` | `id` | 是 | 目的地 id，在同一场景的 `destinations[]` 内唯一。 |
| `point` | `point` | 是 | 目的地坐标。 |
| `label` | `nonEmptyString` | 是 | 目的地展示名。 |

### 3.7 `scenes[].tour`

S3b 导览路线。阶段 1 只校验结构，不校验可达性或视线；`waypoints` 的坐标可以在
加载后由寻路 / 相机二次校验。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `waypoints` | array\<waypoint\> | 是 | 至少 1 个导览站点。 |

`waypoints[]`：

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `id` | `id` | 可选 | 若提供，在同一条 `tour.waypoints[]` 内唯一。 |
| `point` | `point` | 是 | 站点位置。 |
| `label` | `nonEmptyString` | 可选 | 站点名称 / 旁白标题。 |
| `yaw` | `finiteNumber` | 可选 | 到站后的期望朝向，单位弧度。 |
| `dwell` | `finiteNumber` | 可选 | 停留秒数，必须 > 0。 |

### 3.8 `zones[]`

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `id` | `id` | 是 | 区域 id，在同一场景内唯一。 |
| `label` | `nonEmptyString` | 是 | 区域展示名。 |
| `build` | enum | 是 | 本区域几何构建器：`office` / `zones` / `roof` / `floor2`。必须显式声明；多 builder 场景（如 office 主区域 + zones 附属区域）由它唯一决定具名几何来源，不再按顺序或 `scene.build` 回退。 |
| `boundary` | enum | 是 | `exterior`（外墙 / 场景边界）或 `interior`（内部子区域）。 |
| `floor` | `polygon` | 是 | 区域占地多边形，面积 > 0。 |
| `walls` | array\<wallSegment\> | 是 | 阻挡通行的墙段；可以为空数组。 |
| `areas` | array\<area\> | 是 | 装饰地面 / 状态栏定位多边形，见 3.9；可以为空。 |
| `obstacles` | array\<obstacle\> | 是 | 碰撞盒，见 3.10；可以为空。 |
| `seats` | array\<seat\> | 是 | 座位，见 3.11；可以为空。 |
| `furniture` | array\<furniture\> | 是 | 程序化家具，见 3.12；可以为空。 |
| `labels` | array\<label\> | 是 | 地面文字标签，见 3.13；可以为空。 |
| `interactables` | array\<interactable\> | 是 | 互动物件，见 3.14；可以为空。 |
| `map` | object | 是 | 小地图配色，见 3.15。 |
| `mapFurniture` | array\<mapFurniture\> | 是 | 小地图家具矩形，见 3.16；可以为空。 |
| `destination` | object | 可选 | 单区域快捷目的地，见 3.17；场景级目的地优先用 3.6。 |

### 3.9 `zones[].areas[]`

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `id` | `id` | 可选 | 若提供，在同一区域 `areas[]` 内唯一。 |
| `polygon` | `polygon` | 是 | 区域多边形，面积 > 0。 |
| `fill` | `nullableHexColor` | 可选 | 填充色；缺省或 `null` 表示不绘制色块（仍参与状态栏定位）。 |
| `label` | `nonEmptyString` | 可选 | 状态栏 / 提示使用的区域名。 |

### 3.10 `zones[].obstacles[]`

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `id` | `id` | 可选 | 若提供，在同一区域 `obstacles[]` 内唯一。 |
| `x` | `finiteNumber` | 是 | 碰撞盒中心 x。 |
| `z` | `finiteNumber` | 是 | 碰撞盒中心 z。 |
| `width` | `finiteNumber` | 是 | 宽，必须 > 0。 |
| `depth` | `finiteNumber` | 是 | 深，必须 > 0。 |
| `height` | `finiteNumber` | 可选 | 高；若提供必须 > 0。 |
| `color` | `hexColor` | 可选 | 小地图 / 调试颜色。 |

### 3.11 `zones[].seats[]`

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `id` | `id` | 是 | 座位 id，在同一场景的所有区域中唯一。 |
| `x` | `finiteNumber` | 是 | 座位中心 x。 |
| `z` | `finiteNumber` | 是 | 座位中心 z。 |
| `facing` | integer | 是 | 朝向，只能取 `1` 或 `-1`。 |
| `axis` | enum | 可选 | `z`（默认）或 `x`；决定接近点的轴向。 |
| `label` | `nonEmptyString` | 可选 | 座位提示文字。 |
| `height` | `finiteNumber` | 可选 | 座面高度；若提供必须 > 0。 |
| `style` | enum | 可选 | `deskChair` / `armchair` / `bench` / `stool` / `patio`；未知值报错。 |

### 3.12 `zones[].furniture[]`

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `id` | `id` | 可选 | 若提供，在同一区域 `furniture[]` 内唯一。 |
| `kind` | enum | 是 | `counter` / `fridge` / `table` / `desk` / `chair` / `sofa` / `bench` / `stool` / `planter` / `umbrella` / `booth` / `poster` / `rug` / `kiosk` / `lamp` / `screen` / `shelf`；未知 kind 报错。 |
| `x` | `finiteNumber` | 是 | 中心 x。 |
| `z` | `finiteNumber` | 是 | 中心 z。 |
| `width` | `finiteNumber` | 是 | 宽，必须 > 0。 |
| `depth` | `finiteNumber` | 是 | 深，必须 > 0。 |
| `height` | `finiteNumber` | 可选 | 高；若提供必须 > 0。 |
| `color` | `hexColor` | 可选 | 覆盖默认颜色。 |
| `rotation` | `finiteNumber` | 可选 | 绕 Y 轴旋转弧度，0 表示正面朝 +z。 |
| `facing` | `1 \| -1` | 可选 | 朝向简写；`-1` 等价于 `rotation: 3.14159`（转 180°），`1` 等价于 0。`rotation` 存在时优先。 |
| `text` | `nonEmptyString` | 可选 | 展位 / 海报 / 自助屏文案；按纯文本绘制，不解析 HTML。 |

`build: 'zones'` 的区域由 [`src/builders/furniture.js`](../src/builders/furniture.js)
的注册表生成：尺寸、位置、朝向、文案全部来自 JSON；未知 kind 在启动构建时
抛错并指出 `zone <id> furniture[<index>]`。同色家具复用材质，最后由
`zones.js` 按材质合并静态网格（花盆叶片单独用 InstancedMesh）。

### 3.13 `zones[].labels[]`

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `text` | `nonEmptyString` | 是 | 标签文字。 |
| `x` | `finiteNumber` | 是 | 中心 x。 |
| `z` | `finiteNumber` | 是 | 中心 z。 |
| `width` | `finiteNumber` | 是 | 标签宽度，必须 > 0。 |
| `color` | `hexColor` | 是 | 文字颜色。 |

### 3.14 `zones[].interactables[]`

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `id` | `id` | 是 | 互动物件 id，在同一场景的所有区域中唯一。 |
| `kind` | enum | 是 | `pulse`（一次性动画）或 `state`（持久状态）；未知 kind 报错。 |
| `label` | `nonEmptyString` | 是 | 交互提示文字。 |
| `center` | `point` | 是 | 平面中心，用于距离校验。 |
| `actions` | array\<string\> | 是 | 至少 1 个；取值只能是 `start` 或 `toggle`。`pulse` 只允许 `start`，`state` 只允许 `toggle`。 |
| `radius` | `finiteNumber` | 可选 | 交互半径，必须 > 0；缺省由消费方决定（当前实现为 2 米）。客户端 `aim()` 与服务端 `validateInteract()` 读取同一个值；电梯不是 interactable，始终用全局 2 米。 |
| `initial` | boolean | 可选 | 仅 `kind: "state"` 可用；持久状态的初始值。缺省按 `false` 处理。`pulse` 声明 `initial` 会报错。服务端房间的每个场景状态表与客户端本地缓存都从该字段派生，因此改配置即可新增展位 / 灯光初始状态。 |

### 3.15 `zones[].map`

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `fill` | `hexColor` | 是 | 区域填充色。 |
| `stroke` | `hexColor` | 是 | 区域描边色。 |

### 3.16 `zones[].mapFurniture[]`

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `id` | `id` | 可选 | 若提供，在同一区域 `mapFurniture[]` 内唯一。 |
| `x` | `finiteNumber` | 是 | 矩形中心 x。 |
| `z` | `finiteNumber` | 是 | 矩形中心 z。 |
| `width` | `finiteNumber` | 是 | 宽，必须 > 0。 |
| `depth` | `finiteNumber` | 是 | 深，必须 > 0。 |
| `color` | `hexColor` | 可选 | 小地图颜色。 |

### 3.17 `zones[].destination`（可选）

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `point` | `point` | 是 | 目的地坐标。 |
| `label` | `nonEmptyString` | 是 | 目的地展示名。 |

## 4. 校验规则

校验器按以下顺序收集**全部**可收集的错误（版本错误除外，见 4.1）：

1. **根与版本**：根必须是对象；`schemaVersion` 必须是整数 `1`。
2. **结构与类型**：必填字段存在、数组/对象/字符串/数字类型正确、字符串非空。
3. **未知字段**：任何对象上出现未在本文档列出的字段都会报错，路径指向该字段。
4. **枚举值**：`build`、`boundary`、`furniture.kind`、`interactable.kind`、
   `actions[]`、`seat.axis`、`seat.style` 必须在允许集合内。未知 `kind` 一定报错。
5. **id 唯一性**（各域独立）：
   - `scene.id` 在整个配置内唯一；
   - `zone.id` 在同一场景内唯一；
   - `seat.id` 在同一场景内唯一（跨该场景所有区域）；
   - `interactable.id` 在同一场景内唯一（跨该场景所有区域）；
   - `destination.id` 在同一场景的 `destinations[]` 内唯一；
   - `tour.waypoints[].id` 在同一条导览内唯一；
   - 对象里提供 `obstacle.id` / `furniture.id` / `area.id` / `mapFurniture.id` 时，
     各自在同区域的同类数组中唯一。
6. **引用完整**：`space.defaultScene` 必须指向已声明的场景；场景内的区域、座位、
   互动物件、目的地都必须位于合法层级。
7. **几何 sanity**：
   - 所有坐标 / 尺寸必须是有限数；
   - 多边形至少 3 点且面积 > 0；相邻重复顶点报错；显式闭合环合法；
   - 墙段恰好 2 点且长度 > 0；
   - `width` / `depth` / `height` / `labels[].width` / `follow.eyeHeight` /
     `follow.followDistance` / `tour.waypoints[].dwell` 等尺寸 > 0；
   - `spawn` 必须落在本场景至少一个 `zone.floor` 内（含边线）。
8. **版本拒绝**：不支持的 `schemaVersion` 只返回一条 `schemaVersion` 错误，
   不降级、不猜测结构。

### 4.1 版本错误的特例

如果 `schemaVersion` 缺失、不是整数或不是 `1`，校验器立即返回该条错误，
不再检查其余字段。原因是不同版本的结构可能完全不同，继续检查会产生误导性噪音。
错误信息会写明「当前只支持 1」，并提示重新生成 v1 配置或升级校验器。

### 4.2 不在本层校验的内容

以下判断需要构建碰撞网格、寻路或运行时状态，属于加载后的二次校验，**不在**
`validator.js` 中：

- `spawn` 是否能实际行走（是否落在墙里 / 障碍物里）；
- 座位 `approach` 点是否可走、是否能从出生点到达；
- 目的地、导览站点、互动物件是否可达；
- 墙段是否闭合、区域之间是否重叠、障碍物是否越界；
- 多边形是否自相交、是否顺时针；
- 座位 / 家具 / 障碍物之间的物理一致性（例如椅子是否离桌太远）。

## 5. 版本兼容策略

- `schemaVersion` 是**整数**，不是字符串，也不做 `1.0` / `"1"` 的宽松转换。
- v1 校验器只接受 `1`。遇到其它整数返回：
  `unsupported schemaVersion 2: this validator supports only schemaVersion 1; ...`。
  不做静默降级，不会把未知版本当作 v1 读取。
- v1 对未知字段是**严格**的：新增、删除、重命名字段或修改字段类型/含义都视为
  破坏性变更，必须提升 `schemaVersion`（例如 v2）。
- 本轮在 v1 尚无消费者时补齐 S1b/S3b 字段；S3a 又补了 3 个**可选**家具字段
  （`rotation` / `facing` / `text`）与可选 `brand.logoUrl`。这些字段缺省时行为
  不变，现有 v1 配置无需修改；用到它们的配置需要配套的 S3a 读取器。
- 新版本读取器若要兼容 v1，必须显式实现 v1→v2 的迁移或分别校验；不存在默认的
  向后兼容。旧读取器遇到新版本必须拒绝，而不是忽略不认识的部分。
- 校验器常量 `SUPPORTED_SCHEMA_VERSION` 与本文档、示例保持一致；升级时三者
  必须一起改。

## 6. 完整示例

[`config/examples/complete.json`](examples/complete.json) 以现有
`layout.js` 数据为底本生成，并补上目的地 / 导览 / 主题占位字段，覆盖三个真实场景：

- `office`：走廊主区域 + 接待区 + 茶水间；5 个场景目的地；
- `office-2f`：共享大厅 + 会议室 + 休息区 + 茶水间；5 个场景目的地；
- `rooftop`：天台甲板 + 观景 / 餐桌 / 入口定位区域；3 个场景目的地。

三个场景都包含 `floorLabel` / `mapTitle`、`camera.follow`、`tour.waypoints`；
每个 zone 都带 `build`、`areas`、`mapFurniture`；家具类型覆盖 `counter` /
`fridge` / `table` / `bench` / `planter` / `umbrella` / `shelf` 等。
`space.theme` 还演示了 `brand.logoImage` / `brand.fontFamily` / `materials`
占位字段。

> 现有 `layout.js` 里唯一的 camelCase area id `workArea` 在示例中规范化为
> `work-area`，以符合 `id` 语法；`area.id` 不参与任何查找，外置时改名无副作用。

节选（office 场景头部与一个 zone 的关键字段）：

```json
{
  "schemaVersion": 1,
  "space": {
    "id": "demo-space",
    "label": "示例空间",
    "defaultScene": "office",
    "theme": {
      "brand": {
        "name": "Vibe Coding",
        "logoText": "VIBE",
        "logoImage": "office-sky.jpg",
        "fontFamily": "PingFang SC"
      },
      "palette": {
        "accent": "#c58a5a",
        "background": "#eef3ed",
        "surface": "#f7f4ec",
        "text": "#24302f"
      },
      "materials": { "wood": "#c09163", "metal": "#4c575a", "fabric": "#7f9187" }
    }
  },
  "scenes": [
    {
      "id": "office",
      "label": "办公室",
      "floorLabel": "1F",
      "mapTitle": "楼层小地图",
      "spawn": [7.9, 3.4],
      "spawnYaw": -1.95,
      "build": "zones",
      "camera": {
        "floor": [[-10, -3.8], [-7.5, -6], [8.6, -6], [10.4, -4.2], [10.4, 4.9], [9.4, 5.9], [-10, 5.9]],
        "overview": { "target": [0.2, 0, 0], "position": [0.2, 27, 18] },
        "follow": { "yaw": -1.95, "pitch": -0.25, "eyeHeight": 1.65, "followDistance": 2.5 }
      },
      "destinations": [
        { "id": "entry", "point": [7.9, 3.4], "label": "走廊入口" },
        { "id": "reception", "point": [7.2, 2.55], "label": "接待区" }
      ],
      "tour": {
        "waypoints": [
          { "id": "entry", "point": [7.9, 3.4], "label": "走廊入口", "yaw": -1.95, "dwell": 4 }
        ]
      },
      "zones": [
        {
          "id": "office",
          "label": "走廊",
          "build": "office",
          "boundary": "exterior",
          "floor": [[-10, -3.8], [-7.5, -6], [8.6, -6], [10.4, -4.2], [10.4, 4.9], [9.4, 5.9], [-10, 5.9]],
          "areas": [
            { "id": "work-area", "polygon": [[-0.7, -5.2], [8.6, -5.2], [9.4, -4.4], [9.4, -0.4], [-0.7, -0.4]], "fill": "#e0cfad", "label": "开放工位" }
          ],
          "furniture": [
            { "kind": "table", "x": -5.6, "z": -2.95, "width": 3.4, "depth": 1.2, "height": 0.75, "color": "#c09163" }
          ],
          "mapFurniture": [
            { "x": 1, "z": -4.3, "width": 1.18, "depth": 0.4, "color": "#9c785c" }
          ]
        }
      ]
    }
  ]
}
```

完整内容以 `complete.json` 为准。

[`config/examples/furniture-gallery.json`](examples/furniture-gallery.json) 是
**仅用于测试 / 演示**的家具注册表样例：单场景 + 单 `build: "zones"` 区域，
覆盖 `counter` / `fridge` / `bench` / `planter` / `table` / `chair` / `booth` /
`poster` / `kiosk` / `rug` 等 kind。它没有登记到运行时 `sceneSources`，所以不会
出现在页面场景切换里；`test/furniture.test.js` 直接读取它驱动构建器。

**新增场景的完整步骤**（运行时场景来自代码内的登记表，不是自动扫描目录）：

1. 新增 `config/scenes/<id>.json`（一个完整的 v1 空间配置）；
2. 在 `src/layout.js` 的 `sceneSources` 登记该 JSON（顺序即 `sceneOrder`）；
3. 若使用新的 `build` 类型才改 builder 分发，否则复用现有 `office` / `zones` /
   `roof` / `floor2`；
4. 重新运行 `npm run build:site` 并提交产物（服务端从同一份配置计算
   `configHash`）。

> 宿主通过 `createSpace(container, { config })` 注入任意配置尚未实现，属于后续
> 切片；当前只读取上述编译期登记的场景。

## 7. 测试与扩展

```sh
cd projects/f11-office
npm test
```

`test/config.test.js` 当前包含 13 个 `test()`，其中两个 fixture 表共 **65 个
非法 fixture**，每个都用 `assert.deepEqual` 精确断言错误 path 集合（既禁止漏报，
也禁止意外的级联错误）。覆盖：

- `minimal.json` / `complete.json` 均通过；
- 版本缺失、非整数、不支持版本各自返回 `schemaVersion` 路径；
- 未知字段：根 / scene / zone / seat / area / mapFurniture / camera / camera.follow /
  theme / brand / map / destination / tour / waypoint；
- 引用与唯一性：非法或缺失的 `defaultScene`、重复 scene / zone / seat /
  interactable / obstacle / furniture / area / mapFurniture / destination /
  waypoint id；
- 几何：坏多边形、闭合环 + 越界 spawn、相邻重复顶点、零尺寸、spawn 越界；
- 枚举 / 类型：未知 kind、非法 build / boundary / seat style / axis、空 actions；
- **回归**：闭合多边形环 + 越界 spawn 必须报错；闭合环 + 内部 / 边线 spawn 合法；
  显式闭合点合法，其它相邻重复顶点报错；
- 合法配置校验后输入对象不被修改；`complete.json` 覆盖 S1b 所需字段。

新增字段或枚举值时，请同时更新：本文档、`validator.js`、两个示例与测试。
## 8. 新增空间 = 加 JSON + 登记 + 重建

一个「空间」可以是整栋楼，也可以是一间展厅。新增空间的完整流程：

1. **加 JSON**：在 `config/scenes/` 新建一份通过 v1 校验的配置；也可以复制
   [`showroom.json`](scenes/showroom.json)（S3b 展厅：4 个展位、导览、
   聚光灯互动、独立品牌主题）后改数据。
2. **登记**：在 `src/layout.js` 的 `sceneSources` 加 import 与一行登记。
   登记顺序即 `sceneOrder`，场景按钮、导航、服务端场景白名单、出生点 /
   座位 / 互动状态都会按它自动生成。
3. **重建**：`npm test && npm run build:site`，并提交更新后的
   `public/projects/f11-office/` 预构建产物。

几何来源由场景 / 区域的 `build` 决定。使用 `build: 'zones'` 时，背板、台面、
海报、聚光灯（`booth` / `poster` / `kiosk` / `counter` / `lamp` 等 S3a 家具
`kind`）、座位与互动物件全部来自 JSON，**不需要写场景代码**。只有需要全新
几何构建器时才需要改 `src/sdk/createSpace.js` 的 `build` 分发。

场景级 `destinations` 会生成右上角的区域快捷入口（按距出生点由近到远，
最多 3 个）；`tour.waypoints` 会生成左下角导览条（「上一站 / 下一站」）。
多个场景 JSON 合并时 `space` 元数据仍取第一份，但每个场景自己的
`space.theme` 会在切换场景时生效（品牌名 / logo 文字 / accent）。
