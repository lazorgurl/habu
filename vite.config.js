import { defineConfig } from 'vite'
export default defineConfig({
  base: './',
  server: { port: 5199, strictPort: true, hmr: false },
  preview: { port: 5198, strictPort: true },
  build: { target: 'esnext', chunkSizeWarningLimit: 4000, assetsInlineLimit: 0 },
  worker: { format: 'es' }
})
