import { cpSync, mkdirSync } from 'node:fs'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// content/ 在仓库根目录，不属于 public/；构建时复制到 dist/content/，
// 否则线上 fetch('content/*.json') 会被 SPA fallback 成 index.html。
function copyContent() {
  return {
    name: 'copy-content',
    apply: 'build',
    closeBundle() {
      const from = new URL('./content', import.meta.url)
      const to = new URL('./dist/content', import.meta.url)
      mkdirSync(to, { recursive: true })
      cpSync(from, to, { recursive: true })
    },
  }
}

export default defineConfig({
  base: '/vibe-coding-repo/',
  plugins: [react(), tailwindcss(), copyContent()],
})
