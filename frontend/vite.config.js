import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
  ],
  test: {
    // Component tests opt into a DOM with `// @vitest-environment jsdom`.
    environment: 'node',
    setupFiles: ['./src/test/setup.js'],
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

          return 'vendor-core'
        },
      },
    },
    chunkSizeWarningLimit: 600,
  },
})