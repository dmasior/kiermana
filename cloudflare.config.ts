import { bindings, defineConfig } from 'cf/config';

export default defineConfig({
  worker: {
    name: 'kiermana',
    compatibilityDate: '2026-12-17',
    entrypoint: './worker/index.ts',
    domains: ['kiermana.pl'],
    previewUrls: true,
    assets: {
      notFoundHandling: 'single-page-application',
      runWorkerFirst: ['/', '/index.html', '/og.png'],
    },
    env: {
      ASSETS: bindings.assets(),
    },
  },
});
