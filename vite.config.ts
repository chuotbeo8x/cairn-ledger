import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import { defineConfig, loadEnv, type ViteDevServer } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig(({ mode }) => {
  const loadedEnv = loadEnv(mode, process.cwd(), '');
  return {
    plugins: [
      react(),
      tailwindcss(),
      VitePWA({
        registerType: 'autoUpdate',
        includeAssets: [
          'icon.svg',
          'favicon.png',
          'apple-touch-icon.png',
          'pwa-192x192.png',
          'pwa-512x512.png',
          'assets/aistudio/logo-fundhub_9886d8fa.svg',
        ],
        manifest: {
          id: '/',
          name: 'FundHub — Your Funds, One Place',
          short_name: 'FundHub',
          description: 'FundHub — Your Funds, One Place. Nền tảng quản lý quỹ và sổ cái minh bạch cho Cá nhân, Nhóm và Tổ chức.',
          theme_color: '#0080EE',
          background_color: '#f8fafc',
          display: 'standalone',
          orientation: 'portrait',
          start_url: '/',
          scope: '/',
          lang: 'vi',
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
              src: '/icon.svg',
              sizes: 'any',
              type: 'image/svg+xml',
              purpose: 'any',
            },
          ],
        },
        workbox: {
          // Hiện thông báo chung gửi từ /ghost (tính năng F).
          importScripts: ['push-sw.js'],
          // /__/auth & /__/firebase được proxy sang Firebase (authDomain = fundhub.cc) – không trả index.html.
          navigateFallbackDenylist: [/^\/api\//, /^\/__\//],
          globPatterns: ['**/*.{js,css,html,ico,png,svg,woff,woff2}'],
          // Skip precaching heavy or secondary on-demand chunks so initial PWA install stays lean
          globIgnores: [
            '**/exceljs*.js',
            '**/jszip*.js',
            '**/QrScannerModal*.js',
            '**/DatabaseImportModal*.js',
            '**/LandingPageView*.js',
            '**/LegalPageView*.js',
            '**/PublicCyclePage*.js',
            '**/QuickJoinPage*.js',
            '**/AuditExportsView*.js',
            '**/GhostAdminView*.js',
            '**/systemAdminService*.js',
          ],
          maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
          runtimeCaching: [
            {
              urlPattern: /\/assets\/.*\.(?:js|css)$/i,
              handler: 'StaleWhileRevalidate',
              options: {
                cacheName: 'app-on-demand-chunks',
                expiration: {
                  maxEntries: 80,
                  maxAgeSeconds: 60 * 60 * 24 * 30,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'google-fonts-cache',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'gstatic-fonts-cache',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
          ],
        },
        devOptions: {
          enabled: true,
          type: 'module',
        },
      }),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(import.meta.dirname, 'dist');
          const srcAssets = path.resolve(import.meta.dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, { recursive: true, force: true });
          }
        },
      },
      {
        name: 'groq-ai-chat-dev-proxy',
        apply: 'serve',
        configureServer(server: ViteDevServer): void {
          const readDevBody = (
            req: NodeJS.ReadableStream & { readableEnded?: boolean },
            maxBytes: number,
          ): Promise<{ tooLarge: boolean; rawBody: string }> => {
            if (req.readableEnded) {
              return Promise.resolve({ tooLarge: false, rawBody: '' });
            }
            return new Promise((resolve, reject) => {
              let totalBytes = 0;
              let tooLarge = false;
              const chunks: Buffer[] = [];
              req.on('data', (chunk: Buffer) => {
                totalBytes += chunk.byteLength;
                if (totalBytes > maxBytes) {
                  tooLarge = true;
                  return;
                }
                chunks.push(chunk);
              });
              req.on('end', () => {
                resolve({ tooLarge, rawBody: tooLarge ? '' : Buffer.concat(chunks).toString('utf8').trim() });
              });
              req.on('error', reject);
            });
          };

          const MAX_DEV_BODY_BYTES = 256 * 1024;

          server.middlewares.use('/api/chat', async (req, res, next) => {
            const parsedUrl = new URL(req.url || '/', 'http://localhost');
            if (parsedUrl.pathname !== '/') {
              next();
              return;
            }
            try {
              const { tooLarge, rawBody } = await readDevBody(req, MAX_DEV_BODY_BYTES);
              if (tooLarge) {
                res.statusCode = 413;
                res.setHeader('Content-Type', 'application/json; charset=utf-8');
                res.end(JSON.stringify({ error: 'Payload too large.', code: 'PAYLOAD_TOO_LARGE' }));
                return;
              }
              const parsedBody = rawBody ? (JSON.parse(rawBody) as unknown) : undefined;
              const mod = (await server.ssrLoadModule('/api/chat.ts')) as {
                handleAiChatCore: (params: {
                  method?: string;
                  authHeader?: string;
                  body?: unknown;
                  env?: Record<string, string | undefined>;
                }) => Promise<{ status: number; body: Record<string, unknown> }>;
              };
              const result = await mod.handleAiChatCore({
                method: req.method,
                authHeader:
                  typeof req.headers.authorization === 'string'
                    ? req.headers.authorization
                    : undefined,
                body: parsedBody,
                env: { ...process.env, ...loadedEnv },
              });
              res.statusCode = result.status;
              if (result.status === 204) {
                res.end();
                return;
              }
              res.setHeader('Content-Type', 'application/json; charset=utf-8');
              res.end(JSON.stringify(result.body));
            } catch (err) {
              res.statusCode = 500;
              res.setHeader('Content-Type', 'application/json; charset=utf-8');
              res.end(JSON.stringify({ error: (err as Error).message }));
            }
          });

          server.middlewares.use('/api/admin', async (req, res, next) => {
            const parsedUrl = new URL(req.url || '/', 'http://localhost');
            if (parsedUrl.pathname !== '/') {
              next();
              return;
            }
            try {
              const { tooLarge, rawBody } = await readDevBody(req, MAX_DEV_BODY_BYTES);
              if (tooLarge) {
                res.statusCode = 413;
                res.setHeader('Content-Type', 'application/json; charset=utf-8');
                res.end(JSON.stringify({ error: 'Payload too large.', code: 'PAYLOAD_TOO_LARGE' }));
                return;
              }
              const parsedBody = rawBody ? (JSON.parse(rawBody) as unknown) : undefined;
              const mod = (await server.ssrLoadModule('/api/admin.ts')) as {
                handleAdminCore: (params: {
                  method?: string;
                  authHeader?: string;
                  task?: string;
                  body?: unknown;
                  env?: Record<string, string | undefined>;
                }) => Promise<{ status: number; body: Record<string, unknown> }>;
              };
              const result = await mod.handleAdminCore({
                method: req.method,
                authHeader:
                  typeof req.headers.authorization === 'string'
                    ? req.headers.authorization
                    : undefined,
                task: parsedUrl.searchParams.get('task') ?? undefined,
                body: parsedBody,
                env: { ...process.env, ...loadedEnv },
              });
              res.statusCode = result.status;
              if (result.status === 204) {
                res.end();
                return;
              }
              res.setHeader('Content-Type', 'application/json; charset=utf-8');
              res.end(JSON.stringify(result.body));
            } catch (err) {
              res.statusCode = 500;
              res.setHeader('Content-Type', 'application/json; charset=utf-8');
              res.end(JSON.stringify({ error: (err as Error).message }));
            }
          });
        },
      },
    ],
    resolve: {
      dedupe: ['react', 'react-dom'],
      alias: {
        '@': path.resolve(import.meta.dirname, '.'),
      },
    },
    optimizeDeps: {
      include: [
        'react',
        'react-dom',
        'react-dom/client',
        'react/jsx-runtime',
        'react/jsx-dev-runtime',
        'motion/react',
        'lucide-react',
        'firebase/app',
        'firebase/auth',
        'firebase/firestore',
      ],
    },
    build: {
      // exceljs.min (~927 kB) is lazy-loaded on demand for Excel exports and excluded from PWA precache;
      // vendor-firebase-firestore (~558 kB) is the official @firebase/firestore SDK bundle.
      chunkSizeWarningLimit: 1000,
      rolldownOptions: {
        output: {
          codeSplitting: {
            groups: [
              {
                name: 'vendor-react',
                test: /node_modules[\\/](?:react|react-dom|scheduler)[\\/]/,
                priority: 30,
              },
              {
                name: 'vendor-firebase-auth',
                test: /node_modules[\\/](?:@firebase[\\/](?:app|auth|component|logger|util)|firebase[\\/](?:app|auth))/,
                priority: 25,
              },
              {
                name: 'vendor-firebase-firestore',
                test: /node_modules[\\/](?:@firebase[\\/]firestore|firebase[\\/]firestore)/,
                priority: 20,
              },
              {
                name: 'vendor-firebase',
                test: /node_modules[\\/]@?firebase/,
                priority: 15,
              },
              {
                name: 'vendor-icons',
                test: /node_modules[\\/]lucide-react[\\/]/,
                priority: 12,
              },
              {
                name: 'vendor-motion',
                test: /node_modules[\\/](?:motion|motion-dom|motion-utils|framer-motion|@emotion[\\/]is-prop-valid)[\\/]/,
                priority: 10,
                includeDependenciesRecursively: false,
              },
            ],
          },
        },
      },
    },
    server: {
      allowedHosts: true as const,
      hmr: process.env.DISABLE_HMR !== 'true',
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
    preview: {
      allowedHosts: true as const,
    },
  };
});
