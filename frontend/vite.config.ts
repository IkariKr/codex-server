import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  optimizeDeps: { include: ['gpt-tokenizer/encoding/o200k_base'] },
  plugins: [react(), tailwindcss()],
  build: {
    outDir: '../internal/web/dist',
    emptyOutDir: true,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('/src/locales/')) return 'translations';
        },
      },
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/ws/dot': { target: 'http://127.0.0.1:8790', ws: true },
      '/api': {
        target: 'http://127.0.0.1:8790',
        ws: true,
      },
    },
  },
});
