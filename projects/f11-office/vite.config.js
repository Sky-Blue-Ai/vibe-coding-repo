import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

// S2c / S5：多页构建。index.html 是原来的入口，embed.html 是 iframe 壳，
// demo.html 是客户演示页，host-minimal.html 是可直接打开的最小宿主示例。
// 其余配置保持 Vite 默认，build:site 仍通过 --base / --outDir 覆盖输出。
const here = fileURLToPath(new URL('.', import.meta.url));

export default defineConfig({
  build: {
    rollupOptions: {
      input: [
        resolve(here, 'index.html'),
        resolve(here, 'embed.html'),
        resolve(here, 'demo.html'),
        resolve(here, 'host-minimal.html'),
      ],
    },
  },
});
