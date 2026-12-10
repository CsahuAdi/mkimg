import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// The editor renders scenes in the browser with the engine's own renderer, imported from ../engine.
export default defineConfig({
  plugins: [react()],
  // Reachable from other devices on the network (a phone, another laptop), not only this machine.
  server: {
    host: true,
    port: 5173,
    fs: { allow: ['..'] },
    proxy: { '/api': 'http://localhost:8787' },
  },
  preview: { host: true },
})
