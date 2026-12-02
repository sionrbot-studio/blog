export type ContactLocale = 'en' | 'zh-Hans';

export interface ContactWorkerEnv {
  CONTACT_FROM?: string;
  CONTACT_TO?: string;
  ALLOWED_ORIGINS?: string;
  SUBJECT_PREFIX?: string;
}

export interface ContactEmailPayload {
  from: string;
  to: string;
  raw: string;
}

export type EmailSender = (payload: ContactEmailPayload) => Promise<void>;

export const MAX_BODY_BYTES = 32 * 1024;
export const MAX_NAME_LENGTH = 120;
export const MAX_EMAIL_LENGTH = 254;
export const MAX_MESSAGE_LENGTH = 10_000;

const DEFAULT_SUBJECT_PREFIX = '[Contact] Sionrbot personal blog';
const EMAIL_RE = /^[^\s@<>",;\\]+@[^\s@<>",;\\]+\.[^\s@<>",;\\]+$/;

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

interface Copy {
  sentTitle: string;
  sentBody: string;
  invalidTitle: string;
  invalidBody: string;
  forbiddenTitle: string;
  forbiddenBody: string;
  methodTitle: string;
  methodBody: string;
  unsupportedTitle: string;
  unsupportedBody: string;
  tooLargeTitle: string;
  tooLargeBody: string;
  configTitle: string;
  configBody: string;
  failedTitle: string;
  failedBody: string;
  backLink: string;
}

const copyByLocale: Record<ContactLocale, Copy> = {
  en: {
    sentTitle: 'Message sent',
    sentBody: 'Thank you for writing. Your message has been delivered.',
    invalidTitle: 'Check your message',
    invalidBody:
      'Please provide a valid name, email address, and message within the allowed length.',
    forbiddenTitle: 'Request blocked',
    forbiddenBody: 'Messages can only be submitted from the blog contact page.',
    methodTitle: 'Method not allowed',
    methodBody: 'Submit this endpoint using a POST request from the contact form.',
    unsupportedTitle: 'Unsupported submission',
    unsupportedBody: 'Submit the contact form using standard form encoding.',
    tooLargeTitle: 'Message too long',
    tooLargeBody:
      'Your message exceeded the maximum allowed size. Please shorten it and try again.',
    configTitle: 'Contact service unavailable',
    configBody: 'The contact endpoint is not fully configured yet. Please try again later.',
    failedTitle: 'Could not send message',
    failedBody:
      'The mail relay rejected or failed to deliver your message. Please try again later.',
    backLink: 'Back to the blog',
  },
  'zh-Hans': {
    sentTitle: '留言已发送',
    sentBody: '感谢来信，你的留言已成功送达。',
    invalidTitle: '请检查表单内容',
    invalidBody: '请填写有效的姓名、电子邮箱与留言内容，并确保未超过字数限制。',
    forbiddenTitle: '请求未通过校验',
    forbiddenBody: '仅允许从博客联系页面提交留言。',
    methodTitle: '不支持的请求方式',
    methodBody: '请通过联系页面的表单以 POST 方式提交。',
    unsupportedTitle: '不支持的数据格式',
    unsupportedBody: '请使用标准表单提交留言。',
    tooLargeTitle: '内容超出大小限制',
    tooLargeBody: '提交的内容过大，请精简留言后重试。',
    configTitle: '联系服务暂不可用',
    configBody: '联系服务端点尚未完成配置，请稍后再试。',
    failedTitle: '发送失败',
    failedBody: '邮件转发服务暂时未能投递你的留言，请稍后重试。',
    backLink: '返回博客',
  },
};

export function resolveContactLocale(
  rawLocale?: string | null,
  acceptLanguage?: string | null,
): ContactLocale {
  const normalized = rawLocale?.trim().toLowerCase();
  if (normalized === 'zh' || normalized === 'zh-hans' || normalized?.startsWith('zh-')) {
    return 'zh-Hans';
  }
  if (normalized === 'en' || normalized?.startsWith('en-')) {
    return 'en';
  }
  const accept = acceptLanguage?.toLowerCase() ?? '';
  if (/(?:^|,)\s*zh\b/.test(accept)) return 'zh-Hans';
  return 'en';
}

function normalizeBasePath(pathname: string): string {
  const trimmed = pathname.replace(/\/+$/, '');
  return trimmed ? `${trimmed}/` : '/';
}

export function parseAllowedOrigins(raw?: string): Map<string, string> {
  const origins = new Map<string, string>();
  if (!raw) return origins;
  for (const part of raw.split(',')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        origins.set(parsed.origin, normalizeBasePath(parsed.pathname));
      }
    } catch {
      // Ignore malformed configured origin entries.
    }
  }
  return origins;
}

export function isValidEmailAddress(value: string): boolean {
  if (!value || value.length > MAX_EMAIL_LENGTH || hasControlChar(value)) {
    return false;
  }
  return EMAIL_RE.test(value);
}

function tryParseOrigin(value: string | null): string | null {
  if (!value || value === 'null') return null;
  try {
    const parsed = new URL(value);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.origin;
    }
  } catch {
    return null;
  }
  return null;
}

function resolveBackUrl(
  refererHeader: string | null,
  requestOrigin: string | null,
  allowedOrigins: Map<string, string>,
  locale: ContactLocale,
): string | null {
  if (refererHeader) {
    try {
      const parsed = new URL(refererHeader);
      const basePath = allowedOrigins.get(parsed.origin);
      if (
        basePath &&
        (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
        parsed.pathname !== '/' &&
        parsed.pathname.startsWith(basePath)
      ) {
        return parsed.toString();
      }
    } catch {
      // Fall through to origin fallback.
    }
  }
  if (requestOrigin) {
    const basePath = allowedOrigins.get(requestOrigin);
    if (basePath) {
      return `${requestOrigin}${basePath}${locale === 'zh-Hans' ? 'zh/' : ''}`;
    }
  }
  return null;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function renderHtmlResponse(
  status: number,
  locale: ContactLocale,
  title: string,
  body: string,
  backUrl: string | null,
  extraHeaders?: Record<string, string>,
): Response {
  const copy = copyByLocale[locale];
  const backMarkup = backUrl
    ? `<p class="actions"><a href="${escapeHtml(backUrl)}">${escapeHtml(copy.backLink)}</a></p>`
    : '';
  const html = `<!doctype html>
<html lang="${locale}">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="robots" content="noindex" />
    <title>${escapeHtml(title)}</title>
    <style>
      :root {
        color-scheme: light dark;
      }
      body {
        margin: 0;
        padding: 4rem 1.25rem;
        font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
        line-height: 1.6;
        background: Canvas;
        color: CanvasText;
      }
      main {
        max-width: 36rem;
        margin: 0 auto;
        padding-top: 1.5rem;
        border-top: 2px solid currentColor;
      }
      h1 {
        margin: 0 0 0.75rem;
        font-size: 1.5rem;
        font-weight: 600;
      }
      p {
        margin: 0 0 1.25rem;
      }
      .actions a {
        color: inherit;
        text-underline-offset: 0.2em;
      }
    </style>
  </head>
  <body>
    <main>
      <h1>${escapeHtml(title)}</h1>
      <p>${escapeHtml(body)}</p>
      ${backMarkup}
    </main>
  </body>
</html>
`;
  return new Response(html, {
    status,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer',
      'content-security-policy':
        "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'",
      ...extraHeaders,
    },
  });
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    const chunk = bytes.subarray(offset, offset + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

function wrapBase64(encoded: string, width = 76): string {
  const lines: string[] = [];
  for (let i = 0; i < encoded.length; i += width) {
    lines.push(encoded.slice(i, i + width));
  }
  return lines.join('\r\n');
}

export function encodeMimeHeader(value: string): string {
  const clean = value.replace(/[\r\n]+/g, ' ').trim();
  if (/^[\x20-\x7e]*$/.test(clean)) return clean;
  const utf8 = new TextEncoder().encode(clean);
  return `=?UTF-8?B?${bytesToBase64(utf8)}?=`;
}

export interface BuildRawEmailInput {
  from: string;
  to: string;
  replyTo: string;
  name: string;
  message: string;
  subjectPrefix?: string;
  locale: ContactLocale;
  pageUrl?: string | null;
  now?: Date;
  messageId?: string;
}

export function buildRawEmail(input: BuildRawEmailInput): string {
  const prefix = (input.subjectPrefix?.trim() || DEFAULT_SUBJECT_PREFIX).replace(/[\r\n]+/g, ' ');
  const subject = `${prefix} — ${input.name}`;
  const fromDomain = input.from.slice(input.from.lastIndexOf('@') + 1) || 'localhost';
  const dateHeader = (input.now ?? new Date()).toUTCString();
  const messageId = input.messageId ?? `<${crypto.randomUUID()}@${fromDomain}>`;

  const bodyLines = [
    `Name: ${input.name}`,
    `Email: ${input.replyTo}`,
    `Locale: ${input.locale}`,
    ...(input.pageUrl ? [`Page: ${input.pageUrl}`] : []),
    '',
    input.message,
  ];
  const bodyBase64 = wrapBase64(bytesToBase64(new TextEncoder().encode(bodyLines.join('\n'))));

  return [
    `From: ${input.from}`,
    `To: ${input.to}`,
    `Reply-To: ${input.replyTo}`,
    `Subject: ${encodeMimeHeader(subject)}`,
    `Date: ${dateHeader}`,
    `Message-ID: ${messageId}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    bodyBase64,
    '',
  ].join('\r\n');
}

async function readBoundedBytes(
  request: Request,
  maxBytes: number,
): Promise<Uint8Array<ArrayBuffer> | null> {
  const declaredLength = request.headers.get('content-length');
  if (declaredLength !== null) {
    const parsed = Number(declaredLength);
    if (Number.isFinite(parsed) && parsed > maxBytes) return null;
  }
  if (!request.body) return new Uint8Array(new ArrayBuffer(0));
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const merged = new Uint8Array(new ArrayBuffer(total));
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged;
}

interface ParsedFields {
  name: string;
  email: string;
  message: string;
  botcheck: string;
  locale: string;
}

async function parseFormFields(
  contentType: string,
  bytes: Uint8Array<ArrayBuffer>,
): Promise<ParsedFields | null> {
  const mime = contentType.split(';', 1)[0].trim().toLowerCase();
  if (mime === 'application/x-www-form-urlencoded') {
    const params = new URLSearchParams(new TextDecoder().decode(bytes));
    return {
      name: params.get('name') ?? '',
      email: params.get('email') ?? '',
      message: params.get('message') ?? '',
      botcheck: params.get('botcheck') ?? '',
      locale: params.get('locale') ?? '',
    };
  }
  if (mime === 'multipart/form-data') {
    try {
      const formData = await new Response(bytes, {
        headers: { 'content-type': contentType },
      }).formData();
      const field = (key: string) => {
        const value = formData.get(key);
        return typeof value === 'string' ? value : '';
      };
      return {
        name: field('name'),
        email: field('email'),
        message: field('message'),
        botcheck: field('botcheck'),
        locale: field('locale'),
      };
    } catch {
      return null;
    }
  }
  return null;
}

export async function handleContactRequest(
  request: Request,
  env: ContactWorkerEnv,
  sendEmail: EmailSender,
): Promise<Response> {
  const acceptLanguage = request.headers.get('accept-language');
  const fallbackLocale = resolveContactLocale(null, acceptLanguage);
  const allowedOrigins = parseAllowedOrigins(env.ALLOWED_ORIGINS);
  const originHeader = request.headers.get('origin');
  const refererHeader = request.headers.get('referer');
  const requestOrigin =
    originHeader !== null ? tryParseOrigin(originHeader) : tryParseOrigin(refererHeader);
  const fallbackBackUrl = resolveBackUrl(
    refererHeader,
    requestOrigin,
    allowedOrigins,
    fallbackLocale,
  );

  if (request.method !== 'POST') {
    const copy = copyByLocale[fallbackLocale];
    return renderHtmlResponse(
      405,
      fallbackLocale,
      copy.methodTitle,
      copy.methodBody,
      fallbackBackUrl,
      {
        allow: 'POST',
      },
    );
  }

  const from = env.CONTACT_FROM?.trim() ?? '';
  const to = env.CONTACT_TO?.trim() ?? '';
  if (allowedOrigins.size === 0 || !isValidEmailAddress(from) || !isValidEmailAddress(to)) {
    const copy = copyByLocale[fallbackLocale];
    return renderHtmlResponse(
      500,
      fallbackLocale,
      copy.configTitle,
      copy.configBody,
      fallbackBackUrl,
    );
  }

  if (!requestOrigin || !allowedOrigins.has(requestOrigin)) {
    const copy = copyByLocale[fallbackLocale];
    return renderHtmlResponse(403, fallbackLocale, copy.forbiddenTitle, copy.forbiddenBody, null);
  }

  const contentType = request.headers.get('content-type') ?? '';
  const mime = contentType.split(';', 1)[0].trim().toLowerCase();
  if (mime !== 'application/x-www-form-urlencoded' && mime !== 'multipart/form-data') {
    const copy = copyByLocale[fallbackLocale];
    return renderHtmlResponse(
      415,
      fallbackLocale,
      copy.unsupportedTitle,
      copy.unsupportedBody,
      fallbackBackUrl,
    );
  }

  const bytes = await readBoundedBytes(request, MAX_BODY_BYTES);
  if (bytes === null) {
    const copy = copyByLocale[fallbackLocale];
    return renderHtmlResponse(
      413,
      fallbackLocale,
      copy.tooLargeTitle,
      copy.tooLargeBody,
      fallbackBackUrl,
    );
  }

  const fields = await parseFormFields(contentType, bytes);
  if (!fields) {
    const copy = copyByLocale[fallbackLocale];
    return renderHtmlResponse(
      400,
      fallbackLocale,
      copy.invalidTitle,
      copy.invalidBody,
      fallbackBackUrl,
    );
  }

  const locale = resolveContactLocale(fields.locale, acceptLanguage);
  const copy = copyByLocale[locale];
  const backUrl = resolveBackUrl(refererHeader, requestOrigin, allowedOrigins, locale);

  // Silently accept honeypot submissions without sending mail.
  if (fields.botcheck.trim().length > 0) {
    return renderHtmlResponse(200, locale, copy.sentTitle, copy.sentBody, backUrl);
  }

  const name = fields.name.trim();
  const email = fields.email.trim();
  const message = fields.message.replace(/\r\n?/g, '\n').trim();

  if (
    name.length === 0 ||
    name.length > MAX_NAME_LENGTH ||
    hasControlChar(name) ||
    !isValidEmailAddress(email) ||
    message.length === 0 ||
    message.length > MAX_MESSAGE_LENGTH
  ) {
    return renderHtmlResponse(400, locale, copy.invalidTitle, copy.invalidBody, backUrl);
  }

  const raw = buildRawEmail({
    from,
    to,
    replyTo: email,
    name,
    message,
    subjectPrefix: env.SUBJECT_PREFIX,
    locale,
    pageUrl: backUrl,
  });

  try {
    await sendEmail({ from, to, raw });
  } catch (error) {
    console.error('Contact email delivery failed:', error instanceof Error ? error.message : error);
    return renderHtmlResponse(502, locale, copy.failedTitle, copy.failedBody, backUrl);
  }

  return renderHtmlResponse(200, locale, copy.sentTitle, copy.sentBody, backUrl);
}
