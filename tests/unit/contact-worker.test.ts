import { describe, expect, test, vi } from 'vite-plus/test';
import {
  buildRawEmail,
  encodeMimeHeader,
  handleContactRequest,
  MAX_BODY_BYTES,
  MAX_MESSAGE_LENGTH,
  MAX_NAME_LENGTH,
  type ContactEmailPayload,
  type ContactWorkerEnv,
} from '../../workers/contact/src/handler.ts';

const baseEnv: ContactWorkerEnv = {
  CONTACT_FROM: 'contact@example.com',
  CONTACT_TO: 'owner@example.com',
  ALLOWED_ORIGINS:
    'https://sionrbot.github.io/blog/,https://sionrbot-studio.github.io/blog/,https://sionrbot-blog.pgsnotfound404.workers.dev/',
  SUBJECT_PREFIX: '[Contact] Sionrbot personal blog',
};

function formRequest(
  fields: Record<string, string>,
  headers: Record<string, string> = {},
): Request {
  return new Request('https://contact.example.com/', {
    method: 'POST',
    headers: {
      'content-type': 'application/x-www-form-urlencoded;charset=UTF-8',
      origin: 'https://sionrbot.github.io',
      referer: 'https://sionrbot.github.io/blog/contact/',
      ...headers,
    },
    body: new URLSearchParams(fields).toString(),
  });
}

function decodeBase64Utf8(encoded: string): string {
  const binary = atob(encoded.replace(/\r?\n/g, ''));
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

describe('contact worker MIME helpers', () => {
  test('encodes ASCII and UTF-8 MIME headers safely without CR/LF', () => {
    expect(encodeMimeHeader('Hello world')).toBe('Hello world');
    expect(encodeMimeHeader('Line 1\r\nBcc: evil@example.com')).toBe(
      'Line 1 Bcc: evil@example.com',
    );
    const zhHeader = encodeMimeHeader('[Contact] 你好世界');
    expect(zhHeader).toMatch(/^=\?UTF-8\?B\?[A-Za-z0-9+/=]+\?=$/);
    const payload = zhHeader.slice('=?UTF-8?B?'.length, -'?='.length);
    expect(decodeBase64Utf8(payload)).toBe('[Contact] 你好世界');
  });

  test('builds valid RFC 5322 UTF-8 base64 email with Reply-To', () => {
    const raw = buildRawEmail({
      from: 'contact@example.com',
      to: 'owner@example.com',
      replyTo: 'ada@example.test',
      name: 'Ada',
      message: 'Hello from a test.\nSecond line.',
      locale: 'en',
      pageUrl: 'https://sionrbot.github.io/blog/contact/',
      now: new Date('2026-12-02T00:00:00Z'),
      messageId: '<fixed@example.com>',
    });

    const [headerBlock, bodyBlock] = raw.split('\r\n\r\n');
    expect(headerBlock).toContain('From: contact@example.com');
    expect(headerBlock).toContain('To: owner@example.com');
    expect(headerBlock).toContain('Reply-To: ada@example.test');
    expect(headerBlock).toContain('Subject: =?UTF-8?B?');
    expect(headerBlock).toContain('Date: Wed, 02 Dec 2026 00:00:00 GMT');
    expect(headerBlock).toContain('Message-ID: <fixed@example.com>');
    expect(headerBlock).toContain('Content-Type: text/plain; charset=UTF-8');
    expect(headerBlock).toContain('Content-Transfer-Encoding: base64');

    const decodedBody = decodeBase64Utf8(bodyBlock);
    expect(decodedBody).toContain('Name: Ada');
    expect(decodedBody).toContain('Email: ada@example.test');
    expect(decodedBody).toContain('Locale: en');
    expect(decodedBody).toContain('Page: https://sionrbot.github.io/blog/contact/');
    expect(decodedBody).toContain('Hello from a test.\nSecond line.');
  });
});

describe('handleContactRequest', () => {
  test('delivers urlencoded English submissions and returns localized HTML with security headers', async () => {
    const sent: ContactEmailPayload[] = [];
    const response = await handleContactRequest(
      formRequest({
        locale: 'en',
        name: 'Ada Reader',
        email: 'ada@example.test',
        message: 'A real contact message.',
      }),
      baseEnv,
      async (payload) => {
        sent.push(payload);
      },
    );

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('text/html; charset=utf-8');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(response.headers.get('referrer-policy')).toBe('no-referrer');
    expect(response.headers.get('content-security-policy')).toContain("default-src 'none'");

    const html = await response.text();
    expect(html).toContain('<html lang="en">');
    expect(html).toContain('Message sent');
    expect(html).toContain('href="https://sionrbot.github.io/blog/contact/"');

    expect(sent).toHaveLength(1);
    expect(sent[0].from).toBe('contact@example.com');
    expect(sent[0].to).toBe('owner@example.com');
    const [, body] = sent[0].raw.split('\r\n\r\n');
    expect(decodeBase64Utf8(body)).toContain('A real contact message.');
  });

  test('delivers multipart/form-data Chinese submissions with UTF-8 subject and Chinese HTML', async () => {
    const sent: ContactEmailPayload[] = [];
    const data = new FormData();
    data.set('locale', 'zh-Hans');
    data.set('name', '林读者');
    data.set('email', 'lin@example.test');
    data.set('message', '你好，这是一条中文留言。');

    const request = new Request('https://contact.example.com/', {
      method: 'POST',
      headers: {
        origin: 'https://sionrbot-blog.pgsnotfound404.workers.dev',
        referer: 'https://sionrbot-blog.pgsnotfound404.workers.dev/zh/contact/',
      },
      body: data,
    });

    const response = await handleContactRequest(request, baseEnv, async (payload) => {
      sent.push(payload);
    });

    expect(response.status).toBe(200);
    const html = await response.text();
    expect(html).toContain('<html lang="zh-Hans">');
    expect(html).toContain('留言已发送');
    expect(html).toContain('href="https://sionrbot-blog.pgsnotfound404.workers.dev/zh/contact/"');

    expect(sent).toHaveLength(1);
    const [headers, body] = sent[0].raw.split('\r\n\r\n');
    expect(headers).toContain('Reply-To: lin@example.test');
    const subjectLine = headers.split('\r\n').find((line) => line.startsWith('Subject: '))!;
    const encodedSubject = subjectLine.slice('Subject: =?UTF-8?B?'.length, -'?='.length);
    expect(decodeBase64Utf8(encodedSubject)).toContain('林读者');
    expect(decodeBase64Utf8(body)).toContain('你好，这是一条中文留言。');
  });

  test('silently accepts honeypot submissions without sending mail', async () => {
    const sendEmail = vi.fn(async () => {});
    const response = await handleContactRequest(
      formRequest({
        locale: 'en',
        name: 'Bot',
        email: 'bot@example.test',
        message: 'Buy spam',
        botcheck: 'on',
      }),
      baseEnv,
      sendEmail,
    );

    expect(response.status).toBe(200);
    expect(sendEmail).not.toHaveBeenCalled();
  });

  test('rejects non-POST methods with 405 and Allow header', async () => {
    const sendEmail = vi.fn(async () => {});
    const response = await handleContactRequest(
      new Request('https://contact.example.com/', { method: 'GET' }),
      baseEnv,
      sendEmail,
    );

    expect(response.status).toBe(405);
    expect(response.headers.get('allow')).toBe('POST');
    expect(sendEmail).not.toHaveBeenCalled();
  });

  test('rejects missing or disallowed origins with 403 and never echoes untrusted referers', async () => {
    const sendEmail = vi.fn(async () => {});
    const response = await handleContactRequest(
      formRequest(
        { name: 'Ada', email: 'ada@example.test', message: 'Hello' },
        { origin: 'https://evil.example', referer: 'https://evil.example/phish' },
      ),
      baseEnv,
      sendEmail,
    );

    expect(response.status).toBe(403);
    const html = await response.text();
    expect(html).not.toContain('evil.example');
    expect(sendEmail).not.toHaveBeenCalled();
  });

  test('falls back back-link to validated origin base path when referer points elsewhere', async () => {
    const response = await handleContactRequest(
      formRequest(
        { name: 'Ada', email: 'ada@example.test', message: 'Hello' },
        { origin: 'https://sionrbot.github.io', referer: 'https://evil.example/redirect' },
      ),
      baseEnv,
      async () => {},
    );

    expect(response.status).toBe(200);
    const html = await response.text();
    expect(html).toContain('href="https://sionrbot.github.io/blog/"');
    expect(html).not.toContain('evil.example');
  });

  test('uses configured base path and form locale when browser strips cross-origin referer to root', async () => {
    const enResponse = await handleContactRequest(
      formRequest(
        { locale: 'en', name: 'Ada', email: 'ada@example.test', message: 'Hello' },
        {
          origin: 'https://sionrbot-studio.github.io',
          referer: 'https://sionrbot-studio.github.io/',
        },
      ),
      baseEnv,
      async () => {},
    );
    expect(enResponse.status).toBe(200);
    expect(await enResponse.text()).toContain('href="https://sionrbot-studio.github.io/blog/"');

    const zhPagesResponse = await handleContactRequest(
      formRequest(
        { locale: 'zh-Hans', name: '林读者', email: 'lin@example.test', message: '你好' },
        {
          origin: 'https://sionrbot-studio.github.io',
          referer: 'https://sionrbot-studio.github.io/',
        },
      ),
      baseEnv,
      async () => {},
    );
    expect(zhPagesResponse.status).toBe(200);
    expect(await zhPagesResponse.text()).toContain(
      'href="https://sionrbot-studio.github.io/blog/zh/"',
    );

    const zhWorkersResponse = await handleContactRequest(
      formRequest(
        { locale: 'zh-Hans', name: '林读者', email: 'lin@example.test', message: '你好' },
        {
          origin: 'https://sionrbot-blog.pgsnotfound404.workers.dev',
          referer: 'https://sionrbot-blog.pgsnotfound404.workers.dev/',
        },
      ),
      baseEnv,
      async () => {},
    );
    expect(zhWorkersResponse.status).toBe(200);
    expect(await zhWorkersResponse.text()).toContain(
      'href="https://sionrbot-blog.pgsnotfound404.workers.dev/zh/"',
    );
  });

  test('fails closed with 500 when required secrets or origins are missing', async () => {
    const sendEmail = vi.fn(async () => {});
    for (const badEnv of [
      { ...baseEnv, CONTACT_FROM: '' },
      { ...baseEnv, CONTACT_TO: 'not-an-email' },
      { ...baseEnv, ALLOWED_ORIGINS: '' },
    ]) {
      const response = await handleContactRequest(
        formRequest({ name: 'Ada', email: 'ada@example.test', message: 'Hi' }),
        badEnv,
        sendEmail,
      );
      expect(response.status).toBe(500);
    }
    expect(sendEmail).not.toHaveBeenCalled();
  });

  test('rejects unsupported content types with 415', async () => {
    const sendEmail = vi.fn(async () => {});
    const response = await handleContactRequest(
      new Request('https://contact.example.com/', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: 'https://sionrbot.github.io',
        },
        body: JSON.stringify({ name: 'Ada', email: 'ada@example.test', message: 'Hi' }),
      }),
      baseEnv,
      sendEmail,
    );

    expect(response.status).toBe(415);
    expect(sendEmail).not.toHaveBeenCalled();
  });

  test('rejects oversized bodies with 413 even without Content-Length', async () => {
    const sendEmail = vi.fn(async () => {});
    const oversized = new Uint8Array(MAX_BODY_BYTES + 128).fill(97);
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(oversized);
        controller.close();
      },
    });
    const init: RequestInit & { duplex: 'half' } = {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        origin: 'https://sionrbot.github.io',
      },
      body: stream,
      duplex: 'half',
    };
    const response = await handleContactRequest(
      new Request('https://contact.example.com/', init),
      baseEnv,
      sendEmail,
    );

    expect(response.status).toBe(413);
    expect(sendEmail).not.toHaveBeenCalled();
  });

  test('rejects invalid fields and header injection attempts with 400', async () => {
    const sendEmail = vi.fn(async () => {});
    const badPayloads = [
      { name: '', email: 'ada@example.test', message: 'Hello' },
      { name: 'Ada', email: 'invalid-address', message: 'Hello' },
      { name: 'Ada', email: 'ada@example.test', message: '   ' },
      { name: 'Ada\r\nBcc: spy@example.com', email: 'ada@example.test', message: 'Hello' },
      { name: 'Ada', email: 'ada@example.test\r\nBcc: spy@example.com', message: 'Hello' },
      { name: 'a'.repeat(MAX_NAME_LENGTH + 1), email: 'ada@example.test', message: 'Hello' },
      { name: 'Ada', email: 'ada@example.test', message: 'm'.repeat(MAX_MESSAGE_LENGTH + 1) },
    ];

    for (const payload of badPayloads) {
      const response = await handleContactRequest(formRequest(payload), baseEnv, sendEmail);
      expect(response.status).toBe(400);
    }
    expect(sendEmail).not.toHaveBeenCalled();
  });

  test('returns 502 without leaking internal errors when mail delivery fails', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const response = await handleContactRequest(
        formRequest({
          locale: 'zh-Hans',
          name: '林读者',
          email: 'lin@example.test',
          message: '测试投递失败',
        }),
        baseEnv,
        async () => {
          throw new Error('E_RECIPIENT_NOT_ALLOWED: internal-secret-detail');
        },
      );

      expect(response.status).toBe(502);
      const html = await response.text();
      expect(html).toContain('发送失败');
      expect(html).not.toContain('internal-secret-detail');
      expect(errorSpy).toHaveBeenCalledOnce();
    } finally {
      errorSpy.mockRestore();
    }
  });
});
