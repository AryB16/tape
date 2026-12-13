import { defineConfig } from 'vite';

export default defineConfig({
  root: __dirname,
  server: { port: 5173, fs: { allow: ['../..'] } },
  build: { outDir: 'dist', emptyOutDir: true, target: 'es2020' },
});
