import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';
import { readFileSync } from 'fs';

/** The PDF.js worker keeps one name per PDF.js version (not a content hash), as a .js file every server sends as JavaScript. */
const PDFJS_VERSION = JSON.parse(readFileSync(path.resolve(__dirname, 'node_modules/pdfjs-dist/package.json'), 'utf8')).version as string;

const BUILD_ID =
  (process.env.WORKERS_CI_COMMIT_SHA || process.env.GITHUB_SHA || process.env.CF_PAGES_COMMIT_SHA || '').slice(0, 7) || 'dev';
const BUILD_DATE = new Date().toISOString().slice(0, 10);
const APP_VERSION = JSON.parse(readFileSync(path.resolve(__dirname, 'package.json'), 'utf8')).version as string;

/**
 * version.json next to index.html: the running app compares its own version with the deployed one and offers the
 * update. It is a .json file, so the service worker does not keep it (globPatterns) and the check always asks the server.
 */
const versionFile = () => ({
  name: 'qto-version-file',
  apply: 'build' as const,
  generateBundle(this: { emitFile: (f: { type: 'asset'; fileName: string; source: string }) => void }) {
    this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ version: APP_VERSION, build: BUILD_ID, date: BUILD_DATE }) });
  },
});

export default defineConfig(() => {
  return {
    define: {
      __APP_BUILD__: JSON.stringify(`${BUILD_DATE} · ${BUILD_ID}`),
      __APP_VERSION__: JSON.stringify(APP_VERSION),
    },
    plugins: [
      react(),
      tailwindcss(),
      versionFile(),
      VitePWA({
        registerType: 'autoUpdate',
        injectRegister: 'auto',
        includeAssets: ['apple-touch-icon.png', 'icon.svg'],
        manifest: {
          id: '/',
          name: 'حصر الكميات - Quantity Takeoff',
          short_name: 'حصر الكميات',
          description: 'حصر الكميات - Quantity Takeoff | مراجعة وحصر الكميات الهندسية من مخططات PDF وDXF',
          theme_color: '#0d1e31',
          background_color: '#0d1e31',
          display: 'standalone',
          lang: 'ar',
          dir: 'rtl',
          orientation: 'any',
          start_url: '/',
          scope: '/',
          icons: [
            {
              src: '/pwa-192x192.png',
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-maskable-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
        },
        workbox: {
          clientsClaim: true,
          skipWaiting: true,
          cleanupOutdatedCaches: true,
          // .mjs = the PDF.js worker; without it PDF reading would fail offline
          globPatterns: ['**/*.{js,mjs,css,html,ico,png,svg,woff,woff2,wasm}'],
          // The private assistant's engine (~12 MB) is not pre-downloaded with the app: only people who open the
          // assistant fetch it, and it is then kept for offline use (the model itself is stored by WebLLM).
          globIgnores: ['**/webllm-*.js', '**/agentWorker-*.js'],
          runtimeCaching: [
            {
              urlPattern: ({ url }) => /\/assets\/(webllm|agentWorker)-[\w-]+\.js$/.test(url.pathname),
              handler: 'CacheFirst',
              options: { cacheName: 'qto-assistant-engine', expiration: { maxEntries: 6 } },
            },
          ],
          maximumFileSizeToCacheInBytes: 12 * 1024 * 1024,
        },
      }),
    ],
    // The assistant engine in its own chunk, named so the service worker can leave it out of the precache.
    build: {
      rollupOptions: {
        output: {
          manualChunks: (id: string) => (id.includes("@mlc-ai/web-llm") ? "webllm" : undefined),
          assetFileNames: (info: { name?: string; names?: string[] }) =>
            /pdf\.worker/.test(info.names?.[0] || info.name || '') ? `assets/pdf.worker-${PDFJS_VERSION}.js` : 'assets/[name]-[hash][extname]',
        },
      },
    },
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    // Pre-bundling moves libredwg-web away from its .wasm file, so the dev server answered with HTML and DWG failed.
    optimizeDeps: {
      exclude: ['@mlightcad/libredwg-web'],
    },
    server: {
      hmr: process.env.DISABLE_HMR !== 'true',
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
