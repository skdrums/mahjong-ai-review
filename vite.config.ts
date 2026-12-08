import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const API_PORT = Number(process.env.API_PORT || 5178);

export default defineConfig({
  plugins: [react()],
  server: {
    port: Number(process.env.PORT || 5177),
    proxy: { '/api': `http://127.0.0.1:${API_PORT}` },
  },
  test: { include: ['test/**/*.test.ts'] },
});
