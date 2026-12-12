import type { Browser } from '@e2e-dev/web';
import { expect, type Screen } from 'e2e';

export interface FormRequest {
  url: string;
  method: string;
  fields: Record<string, string>;
}

export const contactFields = [
  { id: 'contact-name', label: 'Name', value: 'Ada Reader' },
  { id: 'contact-email', label: 'Email address', value: 'ada@example.test' },
  { id: 'contact-message', label: 'Message', value: 'A browser test message.' },
] as const;
export type ContactField = (typeof contactFields)[number];

export const contactAction = 'http://127.0.0.1:54321/contact';

export const contactSubmission: FormRequest = {
  url: contactAction,
  method: 'POST',
  fields: {
    locale: 'en',
    name: 'Ada Reader',
    email: 'ada@example.test',
    message: 'A browser test message.',
  },
};

export const zhContactSubmission: FormRequest = {
  url: contactAction,
  method: 'POST',
  fields: {
    locale: 'zh-Hans',
    name: '林读者',
    email: 'lin@example.test',
    message: '一条浏览器端中文测试留言。',
  },
};

export const newsletterAction = 'http://127.0.0.1:54321/newsletter';
export const newsletterVariants = [
  { path: '/e2e-newsletter-default/', fields: { email: 'ada@example.test' } },
  {
    path: '/e2e-newsletter/',
    fields: { subscriber_email: 'ada@example.test', list: 'e2e-readers', source: 'fixture' },
  },
] as const;

/** Install before opening the page; context-wide routes also intercept newsletter popups. */
export async function interceptForm(browser: Browser, action: string): Promise<FormRequest[]> {
  const requests: FormRequest[] = [];
  await browser.route(action, async (route) => {
    requests.push({
      url: route.request.url,
      method: route.request.method,
      fields: Object.fromEntries(new URLSearchParams(route.request.postData)),
    });
    await route.fulfill({ contentType: 'text/html', body: '<h1>Intercepted form submission</h1>' });
  });
  return requests;
}

export async function fillValidContact(screen: Screen) {
  for (const field of contactFields) await screen.getByLabel(field.label).fill(field.value);
}

export async function readFieldValidity(browser: Browser, id: string) {
  return browser.evaluate((fieldId) => {
    const input = document.getElementById(fieldId) as HTMLInputElement | HTMLTextAreaElement;
    return {
      valueMissing: input.validity.valueMissing,
      typeMismatch: input.validity.typeMismatch,
      formValid: input.form!.checkValidity(),
    };
  }, id);
}

export async function expectFormSubmission(
  requests: readonly FormRequest[],
  expected: FormRequest,
) {
  await expect.poll(() => requests.length).toBe(1);
  expect(requests[0]).toEqual(expected);
}
