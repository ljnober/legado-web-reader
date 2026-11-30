import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// GitHub Pages 子路径部署。本地 dev 使用默认 base '/'；
// 构建脚本 build:gh-pages 通过 --base /legado-web-reader/ 覆盖，本文件无需改动。
export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: { '@': '/src' },
  },
  build: {
    target: 'es2018',
    chunkSizeWarningLimit: 1100,
  },
});
