import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// 开发服务器把 /api 转发到 Express，避免浏览器跨域。
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: process.env.API_TARGET ?? 'http://127.0.0.1:6767',
        changeOrigin: true,
      },
    },
  },
});
