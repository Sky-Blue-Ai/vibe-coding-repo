# 空间配置 schema v1

一个「空间」（一栋楼、一个办公室、一个天台）的 JSON 契约。v1 描述空间中
有哪些场景、每个场景的区域 / 碰撞 / 座位 / 家具 / 互动物件，以及品牌主题。

- 版本：`schemaVersion: 1`
- 校验器：[`src/config/validator.js`](../src/config/validator.js)（零依赖）
- 示例：[`config/examples/minimal.json`](examples/minimal.json)、
  [`config/examples/complete.json`](examples/complete.json)
- 测试：`npm test`（`test/config.test.js`）

> 本切片只定义并校验数据契约，现有场景代码仍从 `src/layout.js` 读取数据；
> 数据外置由后续切片完成。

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
| `polygon` | `point` 数组，至少 3 个点，鞋带公式面积必须大于 0。v1 不检查自相交。 |
| `wallSegment` | `[point, point]`，恰好 2 个点，且两点不重合（长度 > 0）。 |
| `hexColor` | 6 位十六进制颜色，`#RRGGBB`，例如 `#c58a5a`。 |
| `nonEmptyString` | 非空字符串；只含空白的字符串视为空。 |
| `finiteNumber` | JS `number` 且 `Number.isFinite()` 为真；`NaN`、`Infinity`、数字字符串都不接受。 |

数组字段：`scenes` 至少 1 项，每个 `zones` 至少 1 项；其余数组字段必须存在，
但可以为空数组 `[]`。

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
| `defaultScene` | `id` | 是 | 默认场景，必须等于 `scenes[]` 中某个 `id`。 |
| `theme` | object | 是 | 品牌与配色，见 3.3。 |

### 3.3 `space.theme`

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `brand` | object | 是 | `{ name, logoText }`。 |
| `brand.name` | `nonEmptyString` | 是 | 品牌名。 |
| `brand.logoText` | `nonEmptyString` | 是 | Logo 文字（短文本）。 |
| `palette` | object | 是 | `{ accent, background, surface, text }`。 |
| `palette.accent` | `hexColor` | 是 | 强调色。 |
| `palette.background` | `hexColor` | 是 | 背景色。 |
| `palette.surface` | `hexColor` | 是 | 卡片 / 表面色。 |
| `palette.text` | `hexColor` | 是 | 正文色。 |

### 3.4 `scenes[]`

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `id` | `id` | 是 | 场景 id，在根 `scenes[]` 中唯一。 |
| `label` | `nonEmptyString` | 是 | 场景展示名。 |
| `spawn` | `point` | 是 | 默认出生点；必须落在本场景至少一个 `zones[].floor` 多边形内（含边线）。 |
| `spawnYaw` | `finiteNumber` | 是 | 出生朝向，单位弧度；消费方按需归一化。 |
| `build` | enum | 是 | 几何构建器：`office` / `zones` / `roof` / `floor2`。未知值报错。 |
| `camera` | object | 是 | 相机参数，见 3.5。 |
| `zones` | array\<zone\> | 是 | 至少 1 个区域，见 3.6。 |

### 3.5 `scenes[].camera`

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `floor` | `polygon` | 是 | 相机 / 小地图使用的地面轮廓。 |
| `overview.target` | `vector3` | 是 | 俯视相机的注视点。 |
| `overview.position` | `vector3` | 是 | 俯视相机的位置。 |

### 3.6 `zones[]`

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `id` | `id` | 是 | 区域 id，在同一场景内唯一。 |
| `label` | `nonEmptyString` | 是 | 区域展示名。 |
| `boundary` | enum | 是 | `exterior`（外墙 / 场景边界）或 `interior`（内部子区域）。 |
| `floor` | `polygon` | 是 | 区域占地多边形，面积 > 0。 |
| `walls` | array\<wallSegment\> | 是 | 阻挡通行的墙段；可以为空数组。 |
| `obstacles` | array\<obstacle\> | 是 | 碰撞盒，见 3.7；可以为空。 |
| `seats` | array\<seat\> | 是 | 座位，见 3.8；可以为空。 |
| `furniture` | array\<furniture\> | 是 | 程序化家具，见 3.9；可以为空。 |
| `labels` | array\<label\> | 是 | 地面文字标签，见 3.10；可以为空。 |
| `interactables` | array\<interactable\> | 是 | 互动物件，见 3.11；可以为空。 |
| `map` | object | 是 | 小地图配色，见 3.12。 |
| `destination` | object | 是 | 区域目的地，见 3.13。 |

### 3.7 `zones[].obstacles[]`

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `id` | `id` | 可选 | 若提供，在同一区域 `obstacles[]` 内唯一。 |
| `x` | `finiteNumber` | 是 | 碰撞盒中心 x。 |
| `z` | `finiteNumber` | 是 | 碰撞盒中心 z。 |
| `width` | `finiteNumber` | 是 | 宽，必须 > 0。 |
| `depth` | `finiteNumber` | 是 | 深，必须 > 0。 |
| `height` | `finiteNumber` | 可选 | 高；若提供必须 > 0。 |
| `color` | `hexColor` | 可选 | 小地图 / 调试颜色。 |

### 3.8 `zones[].seats[]`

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

### 3.9 `zones[].furniture[]`

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `id` | `id` | 可选 | 若提供，在同一区域 `furniture[]` 内唯一。 |
| `kind` | enum | 是 | `counter` 或 `fridge`；未知 kind 报错。 |
| `x` | `finiteNumber` | 是 | 中心 x。 |
| `z` | `finiteNumber` | 是 | 中心 z。 |
| `width` | `finiteNumber` | 是 | 宽，必须 > 0。 |
| `depth` | `finiteNumber` | 是 | 深，必须 > 0。 |
| `height` | `finiteNumber` | 可选 | 高；若提供必须 > 0。 |
| `color` | `hexColor` | 可选 | 覆盖默认颜色。 |

### 3.10 `zones[].labels[]`

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `text` | `nonEmptyString` | 是 | 标签文字。 |
| `x` | `finiteNumber` | 是 | 中心 x。 |
| `z` | `finiteNumber` | 是 | 中心 z。 |
| `width` | `finiteNumber` | 是 | 标签宽度，必须 > 0。 |
| `color` | `hexColor` | 是 | 文字颜色。 |

### 3.11 `zones[].interactables[]`

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `id` | `id` | 是 | 互动物件 id，在同一场景的所有区域中唯一。 |
| `kind` | enum | 是 | `pulse`（一次性动画）或 `state`（持久状态）；未知 kind 报错。 |
| `label` | `nonEmptyString` | 是 | 交互提示文字。 |
| `center` | `point` | 是 | 平面中心，用于距离校验。 |
| `actions` | array\<string\> | 是 | 至少 1 个；取值只能是 `start` 或 `toggle`。`pulse` 只允许 `start`，`state` 只允许 `toggle`。 |
| `radius` | `finiteNumber` | 可选 | 交互半径，必须 > 0；缺省由消费方决定（当前实现为 2 米）。 |

### 3.12 `zones[].map`

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `fill` | `hexColor` | 是 | 区域填充色。 |
| `stroke` | `hexColor` | 是 | 区域描边色。 |

### 3.13 `zones[].destination`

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
   - 对象里提供 `obstacle.id` / `furniture.id` 时，各自在同区域的同类数组中唯一。
6. **引用完整**：`space.defaultScene` 必须指向已声明的场景；场景内的区域、座位、
   互动物件都必须位于合法层级（`scenes[].zones[].seats[]` /
   `scenes[].zones[].interactables[]`），不能跨层悬挂。
7. **几何 sanity**：
   - 所有坐标 / 尺寸必须是有限数；
   - 多边形至少 3 点且面积 > 0；
   - 墙段恰好 2 点且长度 > 0；
   - `width` / `depth` / `height` / `labels[].width` 等尺寸 > 0；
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
- 目的地、互动物件是否可达；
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
- 新版本读取器若要兼容 v1，必须显式实现 v1→v2 的迁移或分别校验；不存在默认的
  向后兼容。旧读取器遇到新版本必须拒绝，而不是忽略不认识的部分。
- 同一 `schemaVersion` 内不做「可选字段增量扩展」：因为 v1 拒绝未知字段，
  增量字段会让旧的 v1 校验器失败。需要扩展时请提升版本并同步更新文档、
  校验器与示例。
- 校验器常量 `SUPPORTED_SCHEMA_VERSION` 与本文档、示例保持一致；升级时三者
  必须一起改。

## 6. 完整示例

[`config/examples/complete.json`](examples/complete.json) 是一个两场景（办公室 +
天台）、多区域、包含全部可选字段的合法配置；`npm test` 会校验它。节选：

```json
{
  "schemaVersion": 1,
  "space": {
    "id": "demo-space",
    "label": "示例空间",
    "defaultScene": "office",
    "theme": {
      "brand": { "name": "Vibe Coding", "logoText": "VIBE" },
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
      "id": "office",
      "label": "办公室",
      "spawn": [1, 1],
      "spawnYaw": -1.95,
      "build": "zones",
      "camera": {
        "floor": [[-5, -4], [5, -4], [5, 4], [-5, 4]],
        "overview": { "target": [0, 0, 0], "position": [0, 20, 14] }
      },
      "zones": [
        {
          "id": "main",
          "label": "共享大厅",
          "boundary": "exterior",
          "floor": [[-5, -4], [5, -4], [5, 4], [-5, 4]],
          "walls": [
            [[-5, -4], [5, -4]],
            [[5, -4], [5, 4]],
            [[5, 4], [-5, 4]],
            [[-5, 4], [-5, -4]]
          ],
          "obstacles": [
            { "id": "front-desk", "x": 3, "z": 2, "width": 1.2, "depth": 0.6, "height": 1.05, "color": "#a87f5f" }
          ],
          "seats": [
            {
              "id": "window-stool-0",
              "x": -4,
              "z": -2,
              "facing": -1,
              "axis": "x",
              "label": "高脚凳",
              "height": 0.75,
              "style": "stool"
            }
          ],
          "furniture": [
            { "kind": "counter", "x": 3, "z": 2, "width": 1.2, "depth": 0.6, "height": 1.05 }
          ],
          "labels": [
            { "text": "共享大厅", "x": 0, "z": 3, "width": 2.4, "color": "#f3e7d2" }
          ],
          "interactables": [
            { "id": "coffee", "kind": "pulse", "label": "咖啡机", "center": [4, 3], "actions": ["start"], "radius": 2 },
            { "id": "lights", "kind": "state", "label": "灯开关", "center": [-4.5, 3.5], "actions": ["toggle"] }
          ],
          "map": { "fill": "#e5e6d8", "stroke": "#9eb2a4" },
          "destination": { "point": [0, 0], "label": "大厅入口" }
        }
      ]
    }
  ]
}
```

另一个场景 `rooftop` 使用 `build: "roof"`，结构与 `office` 相同；完整内容以
`complete.json` 为准。

## 7. 测试与扩展

```sh
cd projects/f11-office
npm test
```

`test/config.test.js` 覆盖：

- `minimal.json` / `complete.json` 均通过；
- 版本缺失、非整数、不支持版本各自返回 `schemaVersion` 路径；
- 15+ 个非法 fixture 分别断言精确 path（重复 id、未知 kind、坏多边形、spawn
  越界、零尺寸、未知字段、坏颜色等）；
- 合法配置校验后输入对象不被修改。

新增字段或枚举值时，请同时更新：本文档、`validator.js`、两个示例与测试。