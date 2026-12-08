import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { readFileSync } from 'node:fs'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), {
    name: 'android-asset-links',
    apply: 'build',
    generateBundle() {
      if (process.env.VITE_APP_ENV !== 'production'
        || process.env.VITE_FIREBASE_PROJECT_ID !== 'ai-training-coach-6880b') return
      this.emitFile({
        type: 'asset',
        fileName: '.well-known/assetlinks.json',
        source: readFileSync(new URL('./android-assetlinks.json', import.meta.url)),
      })
    },
  }],
})
