import tailwindcss from '@tailwindcss/vite'
import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'vite'

const API = `http://127.0.0.1:${process.env.HARNESS_DASHBOARD_PORT || 4319}`

export default defineConfig({
  plugins: [vue(), tailwindcss()],
  // ECharts is only loaded by the overview screen.
  build: { chunkSizeWarningLimit: 700 },
  // `changeOrigin` sends the Host header the API accepts.
  server: { host: '127.0.0.1', proxy: { '/api': { target: API, changeOrigin: true } } },
})
