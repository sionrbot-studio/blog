import { test } from '@e2e-dev/web';
import { expect } from 'e2e';
import {
  assertContactConstraints,
  assertFormValid,
  assertNewsletterConstraints,
  assertSubmission,
  contactSubmission,
  interceptForm,
  newsletterAction,
  newsletterVariants,
  zhContactSubmission,
} from '../../../support/e2e-forms.ts';

test('configured contact form validates fields and sends the exact native POST', async ({
  app,
  browser,
  screen,
}) => {
  const requests = await interceptForm(browser, contactSubmission.url);
  await app.open('/contact/');
  await assertContactConstraints(browser, screen, requests);
  await screen.getByRole('button', 'Send message').tap();
  await assertSubmission(requests, contactSubmission);
});

test('configured Chinese contact form sends localized locale in native POST', async ({
  app,
  browser,
  screen,
}) => {
  const requests = await interceptForm(browser, zhContactSubmission.url);
  await app.open('/zh/contact/');
  await expect(screen.getByRole('button', '发送留言')).toBeEnabled();
  await screen.getByLabel('姓名').fill(zhContactSubmission.fields.name);
  await screen.getByLabel('电子邮箱').fill(zhContactSubmission.fields.email);
  await screen.getByLabel('留言').fill(zhContactSubmission.fields.message);
  await assertFormValid(browser);
  await screen.getByRole('button', '发送留言').tap();
  await assertSubmission(requests, zhContactSubmission);
});

for (const { path, fields } of newsletterVariants) {
  test(`newsletter submits native fields from ${path} in a new tab`, async ({
    app,
    browser,
    screen,
  }) => {
    const requests = await interceptForm(browser, newsletterAction);
    await app.open(path);
    await assertNewsletterConstraints(browser, screen, requests);
    await screen.getByLabel('Email address').fill('ada@example.test');
    await assertFormValid(browser);
    await screen.getByRole('button', 'Subscribe').tap();
    await assertSubmission(requests, { url: newsletterAction, method: 'POST', fields });
    await expect(browser).toHaveURL(path);
  });
}
