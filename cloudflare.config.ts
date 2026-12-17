import { defineConfig } from 'cf/config';

export default defineConfig({
  worker: {
    name: 'kiermana',
    compatibilityDate: '2026-12-17',
    domains: ['kiermana.pl'],
    previewUrls: true,
    assets: {
      notFoundHandling: 'single-page-application',
    },
  },
});
