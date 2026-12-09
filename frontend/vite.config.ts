import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'

// The Python backend remains the only source of API behaviour. In development the browser talks only to Vite
// (one origin) and Vite forwards /api to Python, so the session cookie, SameSite=Strict and the X-Requested-With
// CSRF header behave exactly as they do in production. No CORS is needed, and none is enabled on the backend.
const apiTarget = process.env.API_TARGET ?? 'http://127.0.0.1:8000'

export default defineConfig({
  plugins: [react()],
  server: { host: '127.0.0.1', port: 5173, strictPort: true, proxy: { '/api': { target: apiTarget, changeOrigin: false } } },
  build: { outDir: 'dist', sourcemap: true },
  test: {
    environment: 'jsdom',
    setupFiles: './src/test/setup.ts',
    clearMocks: true,
  },
})
