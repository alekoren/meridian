import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import pkg from './package.json' with { type: 'json' };

/**
 * Only the build: the dev server needs inline scripts. connect-src stays open because the user chooses the core's address;
 * everything else comes from the panel's own files. React sets `style` through CSSOM, which style-src does not restrict.
 */
const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:; manifest-src 'self'; connect-src http: https: ws: wss:; base-uri 'none'; form-action 'none'; object-src 'none'";
const csp = { name: 'meridian-csp', apply: 'build' as const, transformIndexHtml: { order: 'pre' as const, handler: (html: string) => html.replace('<meta charset="UTF-8" />', `<meta charset="UTF-8" />\n    <meta http-equiv="Content-Security-Policy" content="${CSP}" />`) } };

// base './' : the panel is served by the core from /ui/ or any sub-folder.
export default defineConfig(({ mode }) => ({
  base: './',
  plugins: [react(), csp],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
    __DEMO__: JSON.stringify(mode === 'demo'),
  },
  build: { target: 'es2022', assetsInlineLimit: 0, chunkSizeWarningLimit: 700 },
  server: { host: true, port: 5173 },
  test: { environment: 'jsdom', include: ['tests/**/*.test.ts', 'src/**/*.test.ts'] },
}));
