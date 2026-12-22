/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import preact from '@preact/preset-vite';
import { licensesPlugin } from './scripts/vite-licenses-plugin.ts';
import { serviceWorkerPlugin } from './scripts/vite-sw-plugin.ts';
import pkg from './package.json' with { type: 'json' };

// `npm run build` → GitHub Pages / any static host (PWA, API-key mode).
// `npm run build:artifact` → unminified build published as a Claude artifact
// (Claude-account mode via the artifact runtime's `sample` capability).
export default defineConfig(({ mode }) => {
  const artifact = mode === 'artifact';
  const buildId = new Date().toISOString();
  return {
    base: './',
    plugins: [preact(), licensesPlugin(), serviceWorkerPlugin({ enabled: !artifact, buildId })],
    define: {
      __APP_VERSION__: JSON.stringify(pkg.version),
      __BUILD_ID__: JSON.stringify(buildId),
      __ARTIFACT_BUILD__: JSON.stringify(artifact),
    },
    build: {
      target: 'es2022',
      outDir: artifact ? 'dist-artifact' : 'dist',
      emptyOutDir: true,
      minify: !artifact,
      sourcemap: false,
      chunkSizeWarningLimit: 2000,
    },
    server: { host: true },
    test: {
      environment: 'happy-dom',
      include: ['tests/unit/**/*.test.{ts,tsx}', 'src/**/*.test.{ts,tsx}', 'runtime/src/**/*.test.ts'],
      globals: false,
    },
  };
});
