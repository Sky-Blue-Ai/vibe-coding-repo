# f11-office 部署指南（Docker / 静态 + 独立 WS）

本文面向「从零把办公室 Demo 跑起来」的部署方，覆盖：

- 一条命令自托管：Docker 多阶段镜像 + `docker compose`
- 环境变量：`PORT`、`OFFICE_HOST`、`ALLOW_TELEPORT`（S2b 联机传送开关，默认关闭）
- 健康探针 `GET /health`
- 静态托管（GitHub Pages / Nginx / S3）+ 独立 WebSocket 服务
- HTTPS / `wss://`、反向代理、CORS 与混合内容
- 常见故障排查

> 只需要本地开发（热更新）时看根目录 README 的「本地启动」，不需要 Docker。

---

## 1. 快速开始（Docker，推荐）

前置：Docker 24+（含 Compose v2），无需在本机安装 Node。

```bash
# 仓库根目录
docker compose up -d --build
```

- 页面：<http://localhost:3000/>
- 探针：<http://localhost:3000/health>
- 日志：`docker compose logs -f`
- 停止：`docker compose down`

等价的手工命令：

```bash
docker build -t f11-office:latest .
docker run --rm -p 3000:3000 \
  -e PORT=3000 -e OFFICE_HOST=0.0.0.0 \
  f11-office:latest
```

打开两个浏览器（或无痕窗口）各输入一个访客姓名，即可互相看到角色、座位、灯光与场景切换。

### 镜像里有什么

多阶段构建（`Dockerfile`）：

1. **build**：`node:22-alpine` 安装全部依赖并执行 `vite build`，产物在 `/app/projects/f11-office/dist`。
2. **runtime**：同一个 Node 22 基础镜像，执行 `npm ci --omit=dev`（只装 `@colyseus/core` / `schema` / `ws-transport` / `express` 等服务端依赖；`three`、`@colyseus/sdk` 已在 `devDependencies`，不进入运行层），只复制 `server/`、服务端需要的 `src/` 模块（`layout` / `version` / `interact` / `roomRules` / `visitor` / `navigation` / `config/validator`）、`config/` 和构建好的 `dist/`；以官方镜像自带的 `node` 用户（UID 1000，非 root）运行。前端渲染源码（three、浏览器端模块）不会进入镜像。

本机模拟的生产依赖约 20 MB（`du -sh node_modules`，`npm ci --omit=dev` 后）；当前 CI 实测镜像 `docker images` 磁盘占用约 272 MB、压缩内容约 66.8 MB（`node:22-alpine` 基础层占大头），具体数值以每次 CI 的 `docker images` 记录为准。镜像不含 Vite、测试脚本和浏览器端渲染源码。

### 重启语义

房间状态（玩家、座位、灯光）都在进程内存里。`docker compose restart` / 重建容器后：

- 页面仍可正常打开，房间服务会重新创建；
- 所有访客需要重新进入，**身份与座位不保持**（当前版本本来就不要求身份保持）；
- `configHash` / `buildVersion` 不变时，新旧浏览器标签刷新后可以重新加入。

---

## 2. 环境变量

| 变量 | 默认值 | 作用 |
| --- | --- | --- |
| `PORT` | `3000`（`--dev` 时为 `5173`） | HTTP 与 WebSocket 共用的监听端口。容器内建议固定 `3000`，用 `-p` 映射宿主机端口。 |
| `OFFICE_HOST` | `0.0.0.0`（`--dev` 时为 `127.0.0.1`） | 监听地址。容器内必须是 `0.0.0.0` 才能被宿主机访问；只在本机反代时可改 `127.0.0.1`。 |
| `ALLOW_TELEPORT` | 关闭 | `1` / `true` / `yes` / `on` 时，服务端允许 SDK `teleport()`，并在生产服务返回的 `index.html` 的 `</head>` 前注入 `window.F11_ALLOW_TELEPORT = true`（客户端据此再发请求）。服务端始终按目标场景导航校验坐标；默认关闭时联机传送返回 `not-authorized`。 |

示例：

```bash
docker run --rm -p 8080:3000 \
  -e PORT=3000 \
  -e OFFICE_HOST=0.0.0.0 \
  -e ALLOW_TELEPORT=0 \
  f11-office:latest
```

Compose 中可覆盖宿主机端口：`F11_PORT=8080 docker compose up -d`。

> `ALLOW_TELEPORT` 是服务端安全开关：房间只读取进程环境变量，**不信任客户端 join options**，因此伪造 `window.F11_ALLOW_TELEPORT` 或房间参数都无法放开传送。启用后 SDK 的 `teleport({ sceneId, x, z })` 才会成功，坐标仍由服务端校验可走。它不会创建 `window.__f11Debug`；调试钩子仍遵循 SDK 的 `debug` 选项（Vite dev 构建默认开启）。生产环境暴露调试入口会绕过部分交互约束，请只在内网 / 演示环境使用。

---

## 3. 健康探针 `GET /health`

```bash
curl -s http://localhost:3000/health
```

```json
{
  "ok": true,
  "status": "open",
  "uptimeSeconds": 42,
  "online": 2,
  "rooms": {
    "count": 1,
    "totalClients": 2,
    "items": [
      { "clients": 2, "locked": false }
    ]
  },
  "schemaVersion": 1,
  "configHash": "10904ea7188f5eed",
  "buildVersion": "1.0.0",
  "scenes": ["office", "office-2f", "rooftop", "showroom"],
  "allowTeleport": false
}
```

字段说明：

- `ok` / `status`：HTTP 恒为 200（房间服务正常时）；`status` 为 `open`（可加入）、`locked` 或 `no-room`。
- `online`：当前办公室房间的在线人数（所有 `office` 房间客户端数之和）。
- `rooms.items`：每个房间的 `clients` 与 `locked`；不返回 `roomId` 等内部标识。
- `configHash`：服务端加载的 `config/scenes/*.json` 指纹；`buildVersion`：wire 结构版本（`package.json` 的 `version`，不覆盖纯渲染差异）。两者用于确认静态前端与 WS 服务来自同一份配置和 wire 协议。
- `allowTeleport`：服务端是否开启 `ALLOW_TELEPORT`。

房间查询失败时返回 HTTP 503 与固定的 `{ "ok": false, "status": "error", "schemaVersion": ..., "configHash": ..., "buildVersion": ..., "scenes": [...] }`；不返回异常消息，具体错误只写服务端日志。Docker 镜像自带 `HEALTHCHECK`，Compose 下可直接 `docker inspect --format '{{.State.Health.Status}}'` 查看。

---

## 4. 静态构建 + 独立 WS 服务

f11-office 的前端是纯静态文件，联机能力由 `server/index.js`（Express + Colyseus WebSocket）提供。两者可以分开部署。

### 4.1 两种构建产物

```bash
cd projects/f11-office
npm ci

npm run build        # → dist/，base 为 /，适合自建静态站 / 独立服务
npm run build:site   # → ../../public/projects/f11-office/，base 为 /vibe-coding-repo/projects/f11-office/，供 GitHub Pages
```

`npm run preview` / `npm start` 会在 3000 端口同时托管 `dist/` 和 WS 房间服务（即 Docker 镜像运行的同一条命令）。

### 4.2 独立部署 WS 服务

在任意支持 Node 22 + WebSocket 的机器（Render / Railway / Fly.io / VPS）上：

```bash
cd projects/f11-office
npm ci
npm run build
PORT=3000 OFFICE_HOST=0.0.0.0 npm start
```

确认反向代理/平台已经放行 WebSocket Upgrade；访问 `/health` 确认 200。

### 4.3 让静态页面指向 WS 服务

客户端只认页面加载前设置的全局变量，不读取 URL 参数（避免 `?server=` 把访客姓名发送到任意地址）：

```html
<script>window.F11_OFFICE_SERVER = 'wss://office.example.com'</script>
```

放置位置：`<head>` 内、入口 `<script type="module" src=".../src/main.js">` 之前。

- 源码位置：`projects/f11-office/index.html`（本地构建生效）。
- GitHub Pages 产物：`public/projects/f11-office/index.html`（`build:site` 的输出，提交进仓库的就是它）。修改源码后要重新 `build:site` 并提交；如果只在 Pages 上注入，也可直接改构建产物，但下次构建会覆盖。
- 同域部署（Nginx/Caddy 把静态页和 WS 放在同一域名）时可以完全不设，客户端回退同源。
- 协议必须是 `http/https/ws/wss` 之一；HTTPS 页面必须用 `wss://`（见第 5 节）。

### 4.4 GitHub Pages 的单机限制

GitHub Pages 只托管静态文件，**不能运行 Node / WebSocket 服务**：

- 直接打开线上 Demo 时，页面会尝试同源连接失败 4 次，然后进入「单人模式」：3D 漫游、点击寻路、坐下、场景切换都可用，但没有其他访客。
- `/health` 在 Pages 上不存在（会被 SPA fallback 成 404/首页），只有独立的 WS 服务才有。
- 要在线联机，必须把 `server/` 部署到别处，并在 Pages 的入口 HTML 注入 `window.F11_OFFICE_SERVER` 指向它；两个产物必须来自**同一个 commit**（见 4.5）。
- Pages 单机无法横向扩展或做服务端持久化；房间状态随 WS 进程重启丢失，这是当前设计预期。

### 4.5 版本必须对齐

客户端 join 时会携带 `configHash` + `buildVersion`，服务端不一致会直接拒绝：

- `configHash` 覆盖 `config/scenes/*.json` 数据；
- `buildVersion` 覆盖 **wire 结构**（Colyseus schema / 互动报文形状 / join 协议），
  取 `package.json` 的 `version`。它**不校验渲染差异**：几何 / 材质 / 观感调整
  不会改变 wire 结构，不需要 bump version，只需重建并部署同一 commit 的产物。

所以静态前端和 WS 服务必须来自同一个 commit。发布新代码时：

1. 递增 `projects/f11-office/package.json` 的 `version`；
2. 重新 `npm run build`（或 `build:site`）并部署静态产物；
3. 同时部署同一 commit 的 WS 服务。

否则状态栏会显示「客户端/服务端版本不一致 · …，请刷新页面或更新」。先 `curl /health` 对比两端的 `configHash` / `buildVersion`。

---

## 5. HTTPS / wss / 反向代理

### 5.1 混合内容

浏览器会阻止 HTTPS 页面连接 `ws://`（混合内容）。规则：

| 页面地址 | 必须使用 |
| --- | --- |
| `https://office.example.com` | `wss://office.example.com` |
| `http://localhost:3000` | `ws://localhost:3000` 或同源 |

如果 `window.F11_OFFICE_SERVER` 写成 `ws://` 而页面是 HTTPS，控制台会出现 Mixed Content 报错，状态栏停留在单人模式。改成 `wss://` 即可。

### 5.2 Caddy（自动 HTTPS，最简）

```caddyfile
office.example.com {
  reverse_proxy 127.0.0.1:3000
}
```

Caddy 会自动申请证书并转发 HTTP 与 WebSocket Upgrade，无需额外配置。

### 5.3 Nginx

```nginx
server {
  listen 443 ssl;
  server_name office.example.com;

  ssl_certificate     /etc/letsencrypt/live/office.example.com/fullchain.pem;
  ssl_certificate_key /etc/letsencrypt/live/office.example.com/privkey.pem;

  location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_read_timeout 3600s;   # 长连接，避免空闲被断开
  }
}
```

缺少 `Upgrade` / `Connection` 头时，页面能加载但联机会一直「连接中断」重试。

### 5.4 CORS 边界（重要）

- **WebSocket 升级本身不走 CORS**：`Upgrade: websocket` 的握手不受同源策略和 `Access-Control-*` 头约束，所以静态页在 Pages、WS 在另一个域名时，WS 连接本身不需要服务端返回 CORS 头。
- 但 Colyseus 客户端加入房间前会先发 **matchmake HTTP 请求**（`POST /matchmake/joinOrCreate/...`，预检时是 `OPTIONS /matchmake/...`），这些请求走浏览器 CORS。Colyseus 框架默认会按请求的 `Origin` 反射 `Access-Control-Allow-Origin`，并返回 `Access-Control-Allow-Credentials: true` 与 `Access-Control-Allow-Headers`。因此跨域联机要成立，反向代理必须**原样透传 `Access-Control-*` 响应头**，并且**放行 `OPTIONS`**；不要在反代层吞掉或改写这些头，也不要把预检请求转成额外认证。
- `/health` 是给探针 / 运维脚本用的，不是给浏览器跨域调用的接口，不需要也不应该依赖 CORS；探针直接请求不受同源限制。
- 框架默认反射 `Origin` 也意味着**服务端不校验来源**：任何知道地址的页面都能发起 matchmake 与 WS 连接。需要限制来源时，应在反向代理层做来源白名单（同时保留 CORS 头透传），或在服务端覆盖 `matchMaker.controller.getCorsHeaders` / 增加 `Origin` 校验。这是当前版本的已知边界，不在本阶段实现。
- 用 Nginx/Caddy 把静态页与 WS 放在同一个域名下可以完全绕开跨域问题，也是推荐做法。

---

## 6. 常见故障排查

| 现象 | 可能原因 | 处理 |
| --- | --- | --- |
| `docker compose up` 后页面 502 / 连接被拒 | 容器未启动或端口映射错误 | `docker compose ps`、`docker compose logs -f`；确认 `-p 宿主机端口:3000`。 |
| `/health` 返回 404 | 生产模式找不到 `dist/`（未构建） | 在镜像流程中确认执行了 `npm run build`；本地 `npm start` 前先 `npm run build`。 |
| `/health` 返回 503 | 房间查询异常 | 查看服务端日志；通常是 matchMaker / 房间创建失败。 |
| 页面能开，状态栏一直「单人模式 · 联机服务不可用」 | 未设置 `window.F11_OFFICE_SERVER`，或地址不可达 | 检查 `/health`；确认全局变量在入口 module 之前；检查混合内容与代理 Upgrade。 |
| 「客户端/服务端版本不一致」 | 静态前端与 WS 服务不是同一 commit | 对比两端 `/health` 的 `configHash` / `buildVersion`，重新构建并部署同一版本。 |
| `wss://` 连不上，`curl /health` 正常 | 反代缺少 WebSocket Upgrade 头 | 按 5.3 增加 `Upgrade` / `Connection`；Caddy 默认支持。 |
| 跨域静态页能打开，但 join 失败（CORS 报错） | matchmake HTTP 的预检 / `Access-Control-*` 头被反代拦截 | 按 5.4 放行 `OPTIONS /matchmake/*` 并透传 `Access-Control-*`。 |
| HTTPS 页面控制台报 Mixed Content | 用了 `ws://` | 改成 `wss://`。 |
| 两个浏览器互相看不见 | 一个进了不同端口/服务，或仍在单人模式 | 两个标签都看状态栏在线人数；`/health` 的 `online` 应随进入增加。 |
| 容器启动即退出 | `PORT` 非法或端口被占用 | `docker logs <id>`；`PORT` 用 1–65535 的整数；`docker run` 的 `-p` 宿主端口冲突时换一个。 |
| 重连后座位/身份没了 | 进程重启，内存状态清零 | 预期行为，当前不做持久化。 |
| `ALLOW_TELEPORT=1` 后 SDK 传送仍返回 `not-authorized` | 页面未注入 `window.F11_ALLOW_TELEPORT`（dev 模式 / 静态托管自行部署） | 生产镜像会注入；其它部署需在页面入口 module 前设置该全局，服务端同意后才会执行。 |
| 镜像构建卡在 `npm ci` | 网络 / npm registry | 配置镜像源或代理后重试；Node 22 与 lockfile 必须匹配。 |

快速自检：

```bash
# 1. 探针
curl -s http://localhost:3000/health | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const h=JSON.parse(s);console.log(h.ok,h.online,h.configHash,h.buildVersion)})"

# 2. 页面
curl -s -o /dev/null -w '%{http_code}\n' http://localhost:3000/

# 3. 两个浏览器进入后，再查在线人数
curl -s http://localhost:3000/health | grep -o '"online":[0-9]*'
```

---

## 7. 安全与运维建议

- 镜像以非 root 的 `node` 用户运行，仅安装生产依赖；不要把 `.env`、Git 历史或测试脚本打进镜像（`.dockerignore` 已处理）。
- 对外提供 HTTPS / `wss://`，只暴露反向代理端口；不要直接把 3000 端口暴露到公网。
- 房间上限为 24 人，单进程单房间；需要多房间/扩容时先引入共享 matchmaker，当前版本不包含。
- 服务端只校验 join 版本、场景白名单、座位与互动距离；移动 pose 由客户端上报（按服务端保存的 pose 校验），不是完整移动权威。对不可信网络有更高要求时请在网关层做限流与认证。