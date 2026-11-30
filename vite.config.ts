import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  root: resolve(import.meta.dirname, 'app'),
  base: './',
  publicDir: resolve(import.meta.dirname, 'app/public'),
  build: { target: 'es2022', outDir: resolve(import.meta.dirname, 'dist'), emptyOutDir: true, chunkSizeWarningLimit: 1600 },
  server: { fs: { allow: [import.meta.dirname] } },
  test: { root: import.meta.dirname, environment: 'node', include: ['tests/**/*.test.ts'] },
});
