// Lighthouse CI. Every page below is demo content, so the list filters itself: delete a demo
// post and it drops out of the run instead of failing it with a confusing 404. Add your own
// pages here as you write them.
const { existsSync } = require('node:fs');

const DIST = './dist';

const PAGES = ['/', '/articles/typography-sampler/', '/about/', '/zh/', '/zh/contact/'];

const file = (p) => `${DIST}${p.endsWith('.html') ? p : p.replace(/\/?$/, '/') + 'index.html'}`;
const built = PAGES.filter((p) => existsSync(file(p)));
// Never hand Lighthouse an empty list on an unsharded run; the home page is always there.
const available = built.length ? built : ['/'];

const shardRaw = process.env.LHCI_SHARD?.trim();
let selected = available;
if (shardRaw) {
  const match = /^([1-9]\d*)\/([1-9]\d*)$/.exec(shardRaw);
  if (!match) {
    throw new Error(`Invalid LHCI_SHARD "${shardRaw}"; expected <index>/<total> (e.g. 1/2)`);
  }
  const index = Number(match[1]);
  const total = Number(match[2]);
  if (index > total) {
    throw new Error(`Invalid LHCI_SHARD "${shardRaw}"; shard index exceeds total`);
  }
  // Round-robin naturally places the long typography sampler into the smaller shard on 5 pages.
  selected = available.filter((_, idx) => idx % total === index - 1);
}

const url = selected.map((p) => `http://localhost${p}`);

module.exports = {
  ci: {
    collect: {
      staticDistDir: DIST,
      url,
      numberOfRuns: 3,
    },
    assert: {
      assertions: {
        'categories:performance': [
          'error',
          {
            minScore: 0.95,
          },
        ],
        'categories:accessibility': [
          'error',
          {
            minScore: 0.95,
          },
        ],
        'categories:best-practices': [
          'error',
          {
            minScore: 0.95,
          },
        ],
        'categories:seo': [
          'error',
          {
            minScore: 0.95,
          },
        ],
      },
    },
    upload: {
      target: 'filesystem',
      outputDir: '.lighthouseci',
    },
  },
};
