import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '.', '');
  // backend/run.py serves FastAPI on 127.0.0.1:5000 by default (PORT in backend/.env).
  const proxyTarget = env.VITE_DEV_API_PROXY_TARGET?.trim() || 'http://127.0.0.1:5000';

  return {
    plugins: [react(), tailwindcss()],
    server: {
      port: 5173,
      proxy: {
        '/api': {
          target: proxyTarget,
          changeOrigin: true,
        },
      },
    },
  };
});
