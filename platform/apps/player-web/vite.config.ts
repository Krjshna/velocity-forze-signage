import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'

const here = dirname(fileURLToPath(import.meta.url))
export default defineConfig({
  base: '/player/',
  plugins: [react()],
  resolve: {
    alias: {
      '@shared': resolve(here, '../../packages/shared/src'),
      '@renderer': resolve(here, '../../packages/renderer/src'),
    },
  },
  server: { port: 5174, host: '127.0.0.1', proxy: { '/api': 'http://127.0.0.1:8787' } },
  build: { outDir: 'dist', emptyOutDir: true, chunkSizeWarningLimit: 1500 },
})
