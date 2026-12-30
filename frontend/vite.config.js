import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Backend runs separately on http://localhost:8787 (see docs/API.md).
// The dev proxy lets the app call /api/* without CORS setup in development.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://localhost:8787',
    },
  },
})
