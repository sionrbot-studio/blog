import { beforeEach, describe, test } from '@e2e-dev/web';
import { expect } from 'e2e';
import { fillValidContact } from '../../../support/e2e-forms.ts';

describe('unconfigured forms', { tags: ['forms'] }, () => {
  beforeEach(async ({ app }) => {
    await app.open('/contact/');
  });

  test('disables contact submission and explains why when no endpoint is configured', async ({
    browser,
    screen,
  }) => {
    await expect(screen.getByRole('heading', 'Contact', { level: 1 })).toBeVisible();
    await expect(screen.getByRole('button', 'Send message')).toBeDisabled();
    await expect(screen.getByText('This form is not connected yet.')).toBeVisible();
    await expect(browser.locator('main form')).not.toHaveAttribute('action', /.+/);
  });

  test('keeps contact submission disabled even after filling all fields', async ({ screen }) => {
    await fillValidContact(screen);

    await expect(screen.getByLabel('Name')).toHaveValue('Ada Reader');
    await expect(screen.getByLabel('Email address')).toHaveValue('ada@example.test');
    await expect(screen.getByLabel('Message')).toHaveValue('A browser test message.');
    await expect(screen.getByRole('button', 'Send message')).toBeDisabled();
  });
});
