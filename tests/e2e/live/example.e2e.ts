import { describe, test } from '@e2e-dev/web';
import { expect } from 'e2e';

describe('live site smoke', { tags: ['smoke'] }, () => {
  test('opens the home page with primary heading and main navigation visible', async ({
    app,
    screen,
  }) => {
    await app.open();

    await expect(screen.getByRole('heading', 'Recent writing', { level: 1 })).toBeVisible();
    await expect(screen.getByRole('navigation', 'Main')).toBeVisible();
  });
});
