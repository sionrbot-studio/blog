import { bindings, defineConfig } from 'cf/config';
import * as entrypoint from './src/index.ts' with { type: 'cf-worker' };

export default defineConfig({
  worker: {
    name: 'sionrbot-blog-contact',
    entrypoint,
    compatibilityDate: '2026-12-02',
    workersDev: false,
    domains: ['contact.sionrbot.xyz'],
    observability: {
      enabled: true,
      traces: {
        enabled: true,
      },
    },
    env: {
      // Store CONTACT_FROM and CONTACT_TO as Worker Secrets so personal email addresses stay out of git.
      // On Cloudflare Email Routing, CONTACT_TO must be a verified destination address.
      CONTACT_EMAIL: bindings.sendEmail(),
      ALLOWED_ORIGINS: bindings.text(
        'https://sionrbot.github.io/blog/,https://sionrbot-studio.github.io/blog/,https://sionrbot-blog.pgsnotfound404.workers.dev/,https://sionrbot.xyz/,https://www.sionrbot.xyz/',
      ),
      SUBJECT_PREFIX: bindings.text('[Contact] Sionrbot personal blog'),
    },
  },
});
