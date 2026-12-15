import { defineConfig } from 'vitest/config';

export default defineConfig({
  // manifold-3d ships a .wasm file that Vite's dependency pre-bundler would
  // otherwise detach from its loader script.
  optimizeDeps: { exclude: ['manifold-3d'] },
  server: { port: 5173, strictPort: false },
  test: { environment: 'node', include: ['src/**/*.test.ts'] },
});
