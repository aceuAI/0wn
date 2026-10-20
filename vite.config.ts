import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// 0wn runs the dashboard through the API server (server/index.ts) in dev.
// `npm run dev:ui` is also supported as a standalone Vite server on port 3000,
// proxying API + WebSocket traffic to the backend on 6800.
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 3000,
    host: '127.0.0.1',
    watch: {
      // Downloaded engines and state files must never trigger a restart.
      ignored: ['**/bin/**', '**/venv/**', '**/.setup-tmp/**', '**/dist/**', '**/.aria2_session']
    },
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:6800',
        changeOrigin: true
      },
      '/ws': {
        target: 'ws://127.0.0.1:6800',
        ws: true
      }
    }
  }
})
