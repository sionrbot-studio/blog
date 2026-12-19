import { describe } from '@e2e-dev/web';
import { expect } from 'e2e';
import { test } from './fixtures/home.ts';

describe('live site smoke', { tags: ['smoke'] }, () => {
  test('opens the home page with primary heading and main navigation visible', async ({ home }) => {
    await expect(home.heading).toBeVisible();
    await expect(home.navigation).toBeVisible();
    await expect(home.blog).toBeVisible();
  });
});
