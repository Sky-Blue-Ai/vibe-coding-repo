# f11-office 自托管镜像：多阶段构建。
#   node 22（与 CI / 运行时一致）→ Vite 构建静态站点 → 仅生产依赖 + 非 root 运行。
#
# 构建（仓库根目录）：
#   docker build -t f11-office:latest .
# 运行：
#   docker run --rm -p 3000:3000 f11-office:latest
# 打开 http://localhost:3000/ ，探针 http://localhost:3000/health

# ---------- 构建阶段 ----------
FROM node:22-alpine AS build
WORKDIR /app/projects/f11-office

ENV NPM_CONFIG_UPDATE_NOTIFIER=false \
    NPM_CONFIG_FUND=false

# 先拷贝锁文件，命中 Docker 层缓存；package.json / lock 不变时不重复安装 devDependencies。
COPY projects/f11-office/package.json projects/f11-office/package-lock.json ./
RUN npm ci --no-audit --no-fund --ignore-scripts

# 只拷贝构建所需内容（.dockerignore 已排除 node_modules / dist 等）。
COPY projects/f11-office/ ./
RUN npm run build

# ---------- 运行阶段 ----------
FROM node:22-alpine AS runtime
WORKDIR /app

ENV NODE_ENV=production \
    PORT=3000 \
    OFFICE_HOST=0.0.0.0 \
    NPM_CONFIG_UPDATE_NOTIFIER=false \
    NPM_CONFIG_FUND=false

# 只安装生产依赖：不包含 vite 等构建工具。
COPY projects/f11-office/package.json projects/f11-office/package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund --ignore-scripts \
    && npm cache clean --force

# 服务端运行时除 dist 外只需要配置加载 / 规则纯函数这一小部分 src，
# 不复制 three / 浏览器渲染等前端源码（这些只在 build 阶段参与打包）。
COPY --chown=node:node projects/f11-office/server ./server
COPY --chown=node:node projects/f11-office/src/layout.js \
     projects/f11-office/src/version.js \
     projects/f11-office/src/interact.js \
     projects/f11-office/src/roomRules.js \
     projects/f11-office/src/visitor.js \
     projects/f11-office/src/navigation.js \
     projects/f11-office/src/safeUrl.js \
     ./src/
COPY --chown=node:node projects/f11-office/src/config ./src/config
COPY --chown=node:node projects/f11-office/config ./config
COPY --from=build --chown=node:node /app/projects/f11-office/dist ./dist

# 官方 node 镜像自带 UID/GID 1000 的 node 用户；进程不以 root 运行。
USER node

EXPOSE 3000

# Alpine 镜像没有 curl，直接用 Node 22 自带的 fetch 探测。
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"]

CMD ["node", "server/index.js"]