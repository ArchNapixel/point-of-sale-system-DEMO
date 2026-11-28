/// <reference types="vitest/config" />
import react from '@vitejs/plugin-react'
import { spawn } from 'node:child_process'
import { defineConfig, loadEnv } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  return {
  // Sync address and key are built in so tablets sync automatically. Set VITE_SYNC_URL to the deployed API for production builds.
  define: {
    'import.meta.env.VITE_SYNC_URL': JSON.stringify(env.VITE_SYNC_URL ?? 'http://localhost:8787'),
    'import.meta.env.VITE_SYNC_KEY': JSON.stringify(env.SYNC_API_KEY ?? ''),
  },
  plugins: [
    react(),
    // `npm run dev` also starts the sync API, so there is nothing to run by hand.
    {
      name: 'start-sync-api',
      apply: 'serve',
      configureServer(server) {
        if (process.env.VITEST) return
        const api = spawn(process.execPath, ['--env-file=.env.local', 'api/server.ts'], { stdio: 'inherit' })
        server.httpServer?.on('close', () => api.kill())
      },
    },
    VitePWA({
      registerType: 'autoUpdate', // ponytail: updates silently; gate on opening hours before real use (workflow §17)
      manifest: { name: 'DEMO POS', short_name: 'POS', display: 'standalone', theme_color: '#ffffff' },
    }),
  ],
  test: { environment: 'node' },
  }
})
