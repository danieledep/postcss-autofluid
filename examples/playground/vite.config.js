import { defineConfig } from 'vite'
import tailwindcss from '@tailwindcss/vite'

// Tailwind runs as a Vite plugin; postcss-autofluid runs afterwards from postcss.config.js.
export default defineConfig({
  plugins: [tailwindcss()],
})
