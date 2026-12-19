import { web } from '@e2e-dev/web';
import type { Target, TargetApp } from 'e2e';

// Each target uses the same static preview. Only isolated variants offer WebKit.
export function browserTargets(
  app: TargetApp,
  { webkit = false, locale }: { webkit?: boolean; locale?: string } = {},
): Target[] {
  const options = { colorScheme: 'light' as const, ...(locale ? { locale } : {}) };
  const desktop = { width: 1280, height: 800 };
  const narrow = { width: 360, height: 800 };
  const targets = [
    { name: 'desktop', app, engine: web({ viewport: desktop, ...options }) },
    { name: 'narrow', app, engine: web({ viewport: narrow, ...options }) },
  ];
  if (webkit) {
    targets.push({
      name: 'webkit',
      app,
      engine: web({ browser: 'webkit', viewport: narrow, ...options }),
    });
  }
  return targets;
}
