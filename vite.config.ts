import { hostname } from 'node:os';
import { alphaTab } from '@coderline/alphatab-vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

// Listens on this machine only unless HOST says otherwise (see the README for the tailnet).
// Requests by IP address are always accepted; by name, only this machine's own names.
const server = {
  host: process.env.HOST || '127.0.0.1',
  port: Number(process.env.PORT) || 5173,
  strictPort: true,
  allowedHosts: ['.ts.net', hostname(), hostname().split('.')[0]],
};

export default defineConfig({
  plugins: [react(), alphaTab()],
  server,
  preview: server,
  worker: { format: 'es' },
  // alphaTab's renderer is one large chunk by design.
  build: { chunkSizeWarningLimit: 1500 },
  optimizeDeps: { exclude: ['onnxruntime-web'] },
  test: { environment: 'node', include: ['src/**/*.test.ts'] },
});
