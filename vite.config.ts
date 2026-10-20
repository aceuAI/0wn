import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 3000,
    host: '0.0.0.0',
    allowedHosts: [
      'pv-8fe1c66253b3-0d00522c-8357-4211-8893-f647e47bea6e.style.dev',
      'localhost',
      '127.0.0.1'
    ],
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
