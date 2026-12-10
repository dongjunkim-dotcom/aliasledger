# Cloudflare Email Routing Worker Template

This optional template routes catch-all project aliases on your own domain (`<project>.<vendor>@yourdomain.com`) to your inbox while optionally forwarding receipt and verification-code payloads to AliasLedger.

## Prerequisites

- A domain managed on Cloudflare DNS
- Cloudflare Email Routing enabled for the domain
- A verified destination address in Cloudflare Email Routing
- Wrangler CLI (`npm install` inside this directory)

## Setup steps

1. Copy the example configuration file:

```bash
cp wrangler.toml.example wrangler.toml
```

2. Edit `wrangler.toml`:
   - Set `FORWARD_TO` to your verified destination email address.
   - Optionally set `ALIASLEDGER_INGEST_URL` to your private ingest endpoint (for example a Cloudflare Tunnel targeting `http://127.0.0.1:4310/api/ingest`).

3. If you enabled `ALIASLEDGER_INGEST_URL`, configure a shared bearer token:

```bash
npx wrangler secret put ALIASLEDGER_INGEST_TOKEN
```

Start the local AliasLedger UI with the same token in your environment:

```bash
ALIASLEDGER_INGEST_TOKEN="your-secret-token" aliasledger ui
```

4. Deploy the worker:

```bash
npm install
npm run deploy
```

5. In the Cloudflare dashboard, open **Email Routing -> Routing rules -> Catch-all address**, set the action to **Send to a Worker**, select `aliasledger-email-worker`, and enable the rule.

6. Configure AliasLedger to issue domain-mode aliases:

```bash
aliasledger init --domain yourdomain.com --mode domain
```

## Forwarding behavior

The worker forwards the original email to `FORWARD_TO` before posting to `ALIASLEDGER_INGEST_URL`. If your local machine is offline or the webhook returns an error, email delivery to your inbox still succeeds and you can ingest saved `.eml` files later with `aliasledger ingest <file.eml>`.
