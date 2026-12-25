import { resolve } from 'node:path';
import { defineConfig } from 'vite';

/**
 * Vite Multi-Page Application (MPA) config preserving all 7 Kalrion.in routes.
 * Legacy stylesheets, scripts, and assets are served verbatim from public/
 * so Phase 1 introduces zero visual or functional regressions.
 */
export default defineConfig({
  root: '.',
  publicDir: 'public',
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:8080',
        changeOrigin: true
      }
    }
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    rollupOptions: {
      input: {
        index: resolve(__dirname, 'index.html'),
        loans: resolve(__dirname, 'loans.html'),
        sip: resolve(__dirname, 'sip.html'),
        gold: resolve(__dirname, 'gold.html'),
        tax: resolve(__dirname, 'tax.html'),
        shop: resolve(__dirname, 'shop.html'),
        admin: resolve(__dirname, 'admin.html'),
        login: resolve(__dirname, 'login.html')
      }
    }
  }
});
