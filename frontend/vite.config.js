import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'
import { pwaOptions } from './pwa.config.js'

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    VitePWA(pwaOptions()),
  ],
  test: {
    // Component tests opt into a DOM with `// @vitest-environment jsdom`.
    environment: 'node',
    setupFiles: ['./src/test/setup.js'],
    // The usual 5 s is too short for the longest tests on a very busy computer.
    testTimeout: 20000,
    // Dummy values so tests never read frontend/.env or reach a real Supabase project.
    env: {
      VITE_SUPABASE_URL: 'http://localhost:54321',
      VITE_SUPABASE_ANON_KEY: 'test-anon-key',
    },
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          const normalizedId = id.replaceAll('\\', '/')

          if (!normalizedId.includes('/node_modules/')) {
            return undefined
          }

          if (
            normalizedId.includes('/node_modules/react/')
            || normalizedId.includes('/node_modules/react-dom/')
            || normalizedId.includes('/node_modules/react-router/')
            || normalizedId.includes('/node_modules/react-router-dom/')
            || normalizedId.includes('/node_modules/scheduler/')
          ) {
            return 'vendor-react'
          }

          if (normalizedId.includes('/node_modules/@supabase/')) {
            return 'vendor-supabase'
          }

          if (
            normalizedId.includes('/node_modules/lucide-react/')
            || normalizedId.includes('/node_modules/recharts/')
            || normalizedId.includes('/node_modules/chart.js/')
          ) {
            return 'vendor-ui-charts'
          }

          // The dashboard tour imports it on demand: its own chunk, fetched only when the tour runs.
          if (normalizedId.includes('/node_modules/driver.js/')) {
            return 'vendor-tour'
          }

          // The emoji box is loaded when it is opened; its font of flags belongs to the Community page.
          if (normalizedId.includes('/node_modules/frimousse/') || normalizedId.includes('/node_modules/country-flag-emoji-polyfill/')) {
            return undefined
          }

          return 'vendor-core'
        },
      },
    },
    chunkSizeWarningLimit: 600,
  },
})