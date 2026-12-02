# Contact Form Worker

Standalone Cloudflare Worker that receives native HTML `POST` submissions from `/contact/` and `/zh/contact/` and forwards them through Cloudflare Email Routing (`send_email`).

## Prerequisites

- A domain managed on Cloudflare DNS with **Email Routing** enabled.
- A verified destination email address in **Cloudflare Dashboard → Email → Email Routing → Destination addresses**.

## Deploy

1. Update `ALLOWED_ORIGINS` in [wrangler.jsonc](./wrangler.jsonc) if the blog is also served from a custom domain.
2. Deploy the Worker using the repository's pinned Wrangler:

```sh
vp exec wrangler deploy --config workers/contact/wrangler.jsonc
```

3. Set the sender and recipient addresses as Worker Secrets (kept out of git):

```sh
vp exec wrangler secret put CONTACT_FROM --config workers/contact/wrangler.jsonc
vp exec wrangler secret put CONTACT_TO --config workers/contact/wrangler.jsonc
```

- `CONTACT_FROM`: an address on your Cloudflare Email Routing domain (for example, `contact@yourdomain.com`).
- `CONTACT_TO`: your verified destination address in Cloudflare Email Routing.

4. (Optional) Bind a custom domain such as `https://contact.yourdomain.com/` under **Workers & Pages → sionrbot-blog-contact → Settings → Domains & Routes**.
5. Set `forms.contact.action` in [src/config.ts](../../src/config.ts) to the deployed Worker URL and rebuild the blog.
