import { defineConfig } from 'cf/config';

export default defineConfig({
  worker: {
    name: 'sionrbot-blog',
    compatibilityDate: '2026-11-05',
    domains: ['sionrbot.xyz', 'www.sionrbot.xyz'],
    workersDev: false,
    // @cloudflare/config defaults previewUrls to workersDev; keep PR Preview URLs enabled explicitly.
    previewUrls: true,
    assets: {
      htmlHandling: 'auto-trailing-slash',
      notFoundHandling: '404-page',
    },
  },
});
