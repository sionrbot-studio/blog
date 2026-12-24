import { test as base } from '@e2e-dev/web';
import { expect } from 'e2e';

declare global {
  interface Window {
    previewViolations: { directive: string; blockedURI: string; sourceFile: string }[];
  }
}

interface Preview {
  open(path: string): Promise<number>;
  expectNoViolations(): Promise<void>;
}

export const test = base.extend<{ preview: Preview }>({
  preview: async ({ app, browser }, use) => {
    await browser.addInitScript(() => {
      window.previewViolations = [];
      window.addEventListener('securitypolicyviolation', (event) => {
        window.previewViolations.push({
          directive: event.effectiveDirective,
          blockedURI: event.blockedURI,
          sourceFile: event.sourceFile,
        });
      });
    });

    await use({
      async open(path) {
        const url = `${app.baseUrl}${path}`;
        const [response] = await Promise.all([
          browser.waitForResponse((response) => response.url === url),
          app.open(url),
        ]);
        return response.status;
      },
      async expectNoViolations() {
        expect(await browser.evaluate(() => window.previewViolations)).toEqual([]);
      },
    });
  },
});
