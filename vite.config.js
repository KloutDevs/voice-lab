import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';

const r = (p) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  server: {
    port: 5001,
    strictPort: true,
    // En dev, el frontend corre en :5001 y el backend en :3000 → proxy de /api.
    proxy: {
      '/api': 'http://localhost:3000',
    },
  },
  build: {
    rollupOptions: {
      input: {
        menu: r('index.html'),
        tester: r('tester/index.html'),
        admin: r('admin/index.html'),
        vad: r('experiments/01-vad/index.html'),
        kws: r('experiments/02-kws/index.html'),
        vosk: r('experiments/02-vosk/index.html'),
      },
    },
  },
});
