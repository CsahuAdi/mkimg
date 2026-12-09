import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// The editor renders scenes in the browser with the engine's own renderer, imported from ../engine.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    fs: { allow: ['..'] },
    proxy: { '/api': 'http://localhost:8787' },
  },
})
