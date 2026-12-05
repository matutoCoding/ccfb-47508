import { defineConfig } from 'vite';

// 斗拱拆装演示系统 —— 纯前端 SPA, 无后端
export default defineConfig({
  base: './',
  server: {
    host: '127.0.0.1',
    port: 5180,
    strictPort: false,
  },
  build: {
    target: 'es2020',
    chunkSizeWarningLimit: 2000,
  },
});
