import autoprefixer from 'autoprefixer';
import tailwindcss from 'tailwindcss';
import { defineConfig } from 'vite';

import tailwindConfig from './tailwind.config';

export default defineConfig({
  // Tailwind + autoprefixer run through Vite's own PostCSS pipeline, configured here instead of a
  // separate postcss.config file so the preset and the config can never drift apart.
  css: {
    postcss: {
      plugins: [tailwindcss({ config: tailwindConfig }), autoprefixer()],
    },
  },
  server: {
    port: 5173,
    host: true,
    proxy: {
      '/api': { target: 'http://localhost:3001', changeOrigin: true },
      '/socket.io': { target: 'http://localhost:3001', ws: true },
    },
  },
  build: {
    target: 'es2020',
    sourcemap: true,
  },
});
