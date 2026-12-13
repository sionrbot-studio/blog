import { beforeEach, describe, test } from '@e2e-dev/web';
import { expect } from 'e2e';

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

  test('keeps contact submission disabled even after filling all fields', async ({
    agent,
    screen,
  }) => {
    const contact = {
      name: 'Ada Reader',
      email: 'ada@example.test',
      message: 'A browser test message.',
    } as const;

    await agent.act(
      'Fill the contact form with name {name}, email {email}, and message {message} without submitting',
      { params: contact },
    );

    await expect(screen.getByLabel('Name')).toHaveValue(contact.name);
    await expect(screen.getByLabel('Email address')).toHaveValue(contact.email);
    await expect(screen.getByLabel('Message')).toHaveValue(contact.message);
    await expect(screen.getByRole('button', 'Send message')).toBeDisabled();
  });
});
