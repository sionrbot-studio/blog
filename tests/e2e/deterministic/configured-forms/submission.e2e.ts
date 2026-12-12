import { describe, test } from '@e2e-dev/web';
import { expect } from 'e2e';
import {
  contactFields,
  contactSubmission,
  expectFormSubmission,
  fillValidContact,
  interceptForm,
  newsletterAction,
  newsletterVariants,
  readFieldValidity,
  zhContactSubmission,
} from '../../../support/e2e-forms.ts';

describe('configured forms submission', { tags: ['forms'] }, () => {
  test.each(contactFields)(
    'blocks contact submission when $label is empty',
    async ({ id, label }, { app, browser, screen }) => {
      const requests = await interceptForm(browser, contactSubmission.url);
      await app.open('/contact/');
      await fillValidContact(screen);
      await screen.getByLabel(label).clear();

      await screen.getByRole('button', 'Send message').tap();

      await expect
        .poll(() => readFieldValidity(browser, id))
        .toMatchObject({ valueMissing: true, formValid: false });
      expect(requests).toHaveLength(0);
    },
  );

  test('blocks contact submission when the email address is malformed', async ({
    app,
    browser,
    screen,
  }) => {
    const requests = await interceptForm(browser, contactSubmission.url);
    await app.open('/contact/');
    await fillValidContact(screen);
    await screen.getByLabel('Email address').fill('invalid-address');

    await screen.getByRole('button', 'Send message').tap();

    await expect
      .poll(() => readFieldValidity(browser, 'contact-email'))
      .toMatchObject({ typeMismatch: true, formValid: false });
    expect(requests).toHaveLength(0);
  });

  test('submits the exact native POST after correcting a rejected contact form', async ({
    app,
    browser,
    screen,
  }) => {
    const requests = await interceptForm(browser, contactSubmission.url);
    await app.open('/contact/');
    const submit = screen.getByRole('button', 'Send message');
    await fillValidContact(screen);
    await screen.getByLabel('Email address').fill('invalid-address');
    await submit.tap();
    await screen.getByLabel('Email address').fill(contactSubmission.fields.email!);

    await submit.tap();

    await expectFormSubmission(requests, contactSubmission);
  });

  test('submits the Chinese contact form with localized locale in native POST', async ({
    app,
    browser,
    screen,
  }) => {
    const requests = await interceptForm(browser, zhContactSubmission.url);
    await app.open('/zh/contact/');
    await screen.getByLabel('姓名').fill(zhContactSubmission.fields.name!);
    await screen.getByLabel('电子邮箱').fill(zhContactSubmission.fields.email!);
    await screen.getByLabel('留言').fill(zhContactSubmission.fields.message!);

    await screen.getByRole('button', '发送留言').tap();

    await expectFormSubmission(requests, zhContactSubmission);
  });

  test('blocks newsletter submission when the email address is empty', async ({
    app,
    browser,
    screen,
  }) => {
    const requests = await interceptForm(browser, newsletterAction);
    await app.open('/e2e-newsletter-default/');

    await screen.getByRole('button', 'Subscribe').tap();

    await expect
      .poll(() => readFieldValidity(browser, 'newsletter-email'))
      .toMatchObject({ valueMissing: true, formValid: false });
    expect(requests).toHaveLength(0);
  });

  test('blocks newsletter submission when the email address is malformed', async ({
    app,
    browser,
    screen,
  }) => {
    const requests = await interceptForm(browser, newsletterAction);
    await app.open('/e2e-newsletter-default/');
    await screen.getByLabel('Email address').fill('invalid-address');

    await screen.getByRole('button', 'Subscribe').tap();

    await expect
      .poll(() => readFieldValidity(browser, 'newsletter-email'))
      .toMatchObject({ typeMismatch: true, formValid: false });
    expect(requests).toHaveLength(0);
  });

  test.each(newsletterVariants)(
    'submits native newsletter fields in a new tab from $path without leaving the page',
    async ({ path, fields }, { app, browser, screen }) => {
      const requests = await interceptForm(browser, newsletterAction);
      await app.open(path);
      await screen.getByLabel('Email address').fill('ada@example.test');

      await screen.getByRole('button', 'Subscribe').tap();

      await expect(browser.locator('form:has(#newsletter-email)')).toHaveAttribute(
        'target',
        '_blank',
      );
      await expectFormSubmission(requests, { url: newsletterAction, method: 'POST', fields });
      await expect(browser).toHaveURL(path);
    },
  );
});
