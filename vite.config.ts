import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Client lives in ./client, the API server serves the production build from dist/public.
export default defineConfig({
  root: 'client',
  plugins: [react()],
  build: {
    outDir: '../dist/public',
    emptyOutDir: true,
    sourcemap: false,
  },
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://127.0.0.1:3000',
    },
  },
});
