import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// `npx vite build --outDir <dir>` builds into a private folder that
// `node server/index.mjs --dist <dir>` can serve.
export default defineConfig({
  plugins: [react()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: false,
  },
  server: {
    proxy: {
      '/api': 'http://localhost:4400',
      '/images': 'http://localhost:4400',
    },
  },
})
