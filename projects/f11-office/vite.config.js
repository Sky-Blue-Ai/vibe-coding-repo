import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

// S2c：多页构建。index.html 是原来的入口，embed.html 是 iframe 壳。
// 其余配置保持 Vite 默认，build:site 仍通过 --base / --outDir 覆盖输出。
const here = fileURLToPath(new URL('.', import.meta.url));

export default defineConfig({
  build: {
    rollupOptions: {
      input: [resolve(here, 'index.html'), resolve(here, 'embed.html')],
    },
  },
});