# Cloudflare email forwarding template

This optional Worker forwards original email to a verified inbox and can post bounded raw MIME to AliasLedger. Forwarding is attempted before ingestion. A webhook failure does not undo a completed forward; a forwarding failure is surfaced to Cloudflare rather than swallowed. Actual delivery still depends on Cloudflare and the destination provider.

## Setup

1. Enable Email Routing for your Cloudflare-managed domain and verify the destination address.
2. Copy `wrangler.toml.example` to `wrangler.toml` in this directory. Set `FORWARD_TO`; it is required. The local configuration file is gitignored.
3. Install the template's tooling with `npm install` (PowerShell: `npm.cmd install`).
4. If ingestion is wanted, configure the secured endpoint described below and set `ALIASLEDGER_INGEST_URL` to its HTTPS URL.
5. Store the shared secret using `npx wrangler secret put ALIASLEDGER_INGEST_TOKEN` (PowerShell: `npx.cmd`).
6. Deploy with `npm run deploy`, then select the Worker in the domain's catch-all routing rule.
7. Configure local aliases with `aliasledger init --domain aliases.example.com --mode domain`, using your actual routed domain.

See the [Cloudflare email handler API](https://developers.cloudflare.com/email-routing/email-workers/runtime-api/) for current provider requirements. Deployment, DNS and real inbox delivery have not been tested by the local repository tests.

## Securing ingestion

The Worker cannot call `127.0.0.1` on your computer. A separately configured tunnel/reverse proxy must expose **only** `POST /api/ingest`, reject every other route, and rewrite the upstream Host to `127.0.0.1:4310` (or your selected local port). Keep the full dashboard private. Use a dedicated, unpredictable secret and configure the same value on both ends. No tunnel is provisioned by this template.

On POSIX (from the main repository directory):

```sh
export ALIASLEDGER_INGEST_TOKEN="replace-with-your-private-secret"
node dist/cli/index.js ui
```

On PowerShell (from the main repository directory):

```powershell
$env:ALIASLEDGER_INGEST_TOKEN = "replace-with-your-private-secret"
node dist/cli/index.js ui
```

After `npm link`, you can substitute `aliasledger ui` in either shell. HTTP ingest stays disabled without a local token. The Worker skips ingestion when either endpoint or token is absent. Both sides use the `Authorization: Bearer` header; neither puts the token in the URL. The local server rejects nonlocal browser Origins even with a token.

## Limits and failures

The Worker accepts at most 128 KiB of raw email for ingestion, rejects oversized streams without truncating them into partial receipts, and limits stream reading and fetch to five seconds each. Larger messages are still forwarded to the inbox. Redirects and non-HTTPS ingest URLs are refused. Logs contain a generic failure message, never the token, URL or email contents.

Raw MIME and the envelope recipient are posted so decoding happens in the ledger parser. Attachments are not extracted. If ingestion fails, save the forwarded `.eml` and import it later with `aliasledger ingest ./receipt.eml`. This template has no persistent retry queue.

The main repository's `npm run typecheck` checks this Worker's TypeScript. Its local tests cover forwarding order, failed webhooks, missing credentials and bounded reads. `npm run deploy` is the only deployment command; deployment is optional.
