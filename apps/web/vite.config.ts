import autoprefixer from 'autoprefixer';
import tailwindcss from 'tailwindcss';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

import tailwindConfig from './tailwind.config';

/**
 * API origin for the dev/preview proxies. Read at server start (not build time) so the same
 * production bundle works against any backend, and tests can point the proxy at an ephemeral port.
 *
 * 127.0.0.1, not `localhost`: on Windows `localhost` resolves to ::1 first while the server binds
 * 0.0.0.0 (IPv4), which makes the proxy fail the upgrade with a 500.
 */
const API_TARGET = process.env.PARTY_API_URL ?? process.env.VITE_API_URL ?? 'http://127.0.0.1:3001';

const proxy = {
  '/api': { target: API_TARGET, changeOrigin: true },
  '/socket.io': { target: API_TARGET, ws: true, changeOrigin: true },
};

export default defineConfig({
  // Tailwind + autoprefixer run through Vite's own PostCSS pipeline, configured here instead of a
  // separate postcss.config file so the preset and the config can never drift apart.
  css: {
    postcss: {
      plugins: [tailwindcss({ config: tailwindConfig }), autoprefixer()],
    },
  },
  plugins: [
    VitePWA({
      registerType: 'autoUpdate',
      // Precache the app shell so a phone that loses signal still opens to the join screen.
      includeAssets: ['icons/apple-touch-icon.png'],
      manifest: false, // we ship a hand-written public/manifest.webmanifest
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
        // The realtime API must never be served from the cache.
        navigateFallbackDenylist: [
          /^\/api/,
          /^\/socket\.io/,
          /^\/(nightshift|party-tables|mela|sunset)\.html/,
        ],
        runtimeCaching: [
          {
            urlPattern: /^https:\/\/fonts\.(googleapis|gstatic)\.com\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'google-fonts',
              expiration: { maxEntries: 20, maxAgeSeconds: 60 * 60 * 24 * 365 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
        ],
      },
      devOptions: { enabled: false },
    }),
  ],
  server: {
    port: 5173,
    host: true,
    proxy,
  },
  // `vite preview` needs its own proxy: it serves the production build and, without this, the
  // client would try to reach the API on the web origin (E2E caught exactly that).
  preview: {
    port: 5173,
    host: true,
    proxy,
  },
  build: {
    target: 'es2020',
    sourcemap: true,
  },
});
