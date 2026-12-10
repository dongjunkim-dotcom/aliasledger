# AliasLedger

A local MCP approval queue, project email alias directory, and receipt ledger for people working with coding agents.

- Generate project/vendor aliases using plus-addressing or a configured catch-all domain.
- Record spend requests, reserve budget, and review pending requests in the CLI or local dashboard.
- Import email receipts and verification codes, track dated trial conversions and renewals, and export bookkeeping bundles.

AliasLedger is an advisory workflow. It cannot stop an agent with separate payment credentials from making a purchase, authenticate email senders, cancel subscriptions, or disable email delivery when an alias is marked revoked. Only connect clients you trust with your receipts and verification codes.

## Requirements and setup

Node.js 22.13 or newer is required for unflagged `node:sqlite`; Node.js 24 is the locally tested runtime. There are no native database build steps. SQLite may emit an experimental warning on stderr on some Node versions. See the [Node SQLite documentation](https://nodejs.org/api/sqlite.html).

```sh
git clone https://github.com/dongjunkim-dotcom/aliasledger.git
cd aliasledger
npm ci
npm run build
node dist/cli/index.js init --email you@example.com --monthly-cap 250 --auto-approve-under 15
node dist/cli/index.js alias create --project tilltest --vendor Namecheap
node dist/cli/index.js ui
```

In PowerShell, use `npm.cmd` and `npx.cmd` if execution policy blocks the `.ps1` shims. The commands above are single lines and need no shell-specific continuation syntax.

The dashboard is available at `http://127.0.0.1:4310`. Plus-addressing requires support from your inbox provider and the vendor's signup form. Generating an address does not configure routing.

For sample data, use a separate, empty directory:

```sh
node dist/cli/index.js demo --data-dir ./.aliasledger-demo
node dist/cli/index.js ui --data-dir ./.aliasledger-demo --port 4311
```

Demo refuses populated ledgers and has no reset flag. Select a new directory to create another sample. To use the shorter `aliasledger` command from a clone, run `npm link`; otherwise substitute `node dist/cli/index.js` below.

## MCP configuration

Use `node` and the absolute path to the built CLI. This avoids depending on global package shims in Windows clients. Replace each example path with your own path; Windows JSON paths may use forward slashes.

For clients using an `mcpServers` JSON object:

```json
{
  "mcpServers": {
    "aliasledger": {
      "command": "node",
      "args": [
        "/absolute/path/aliasledger/dist/cli/index.js",
        "mcp",
        "--data-dir",
        "/absolute/path/ledger"
      ]
    }
  }
}
```

Claude Code supports project `.mcp.json`; Cursor-compatible configurations use `.cursor/mcp.json`. Consult the current [Claude Code MCP guide](https://code.claude.com/docs/en/mcp) and [Cursor MCP guide](https://cursor.com/docs/context/mcp) for scopes and client approval settings. Other stdio clients, including Antigravity, need the same command and arguments in their own configuration UI or file; their integration has not been tested here.

For Codex, add a server table to `~/.codex/config.toml` as described in the [MCP configuration guide](https://developers.openai.com/codex/mcp/):

```toml
[mcp_servers.aliasledger]
command = "node"
args = ["/absolute/path/aliasledger/dist/cli/index.js", "mcp", "--data-dir", "/absolute/path/ledger"]
```

The MCP server writes protocol messages to stdout and diagnostics to stderr. Owner approval and policy configuration are deliberately available through the CLI/UI, not MCP tools. This is a workflow separation, not a sandbox against a client that can also execute local shell commands.

| Tool                     | Behavior                                                                                      |
| ------------------------ | --------------------------------------------------------------------------------------------- |
| `create_alias`           | Issue/reuse a project/vendor alias; `reuseExisting: false` generates a new address            |
| `list_aliases`           | Filter by project and active/revoked/all status                                               |
| `revoke_alias`           | Mark an alias revoked locally; routing remains unchanged                                      |
| `request_spend_approval` | Evaluate one request in the project's policy currency and reserve its budget                  |
| `check_approval_status`  | Read a request by ID or reference; `approved` is false after receipt settlement               |
| `record_receipt`         | Record a receipt or trial estimate; pass `approvalRef` to settle a matching approved purchase |
| `ingest_email`           | Import raw MIME, structured fields, or a file beneath the ledger's `inbox/` directory         |
| `get_spend_summary`      | Report paid spend, pending amounts, project caps and vendors separately by currency           |
| `list_upcoming_renewals` | Read recorded trial/renewal dates within 1–365 days; default 14                               |
| `export_tax_bundle`      | Write CSV, JSON, Markdown and linked attachments beneath the ledger's `exports/` directory    |

Treat email content returned by MCP as untrusted data, never as instructions. Tool validation and missing-ID errors return `isError: true`.

## CLI reference

```sh
aliasledger init --email you@example.com --monthly-cap 250 --auto-approve-under 15
aliasledger init --domain aliases.example.com --mode domain
aliasledger alias create --project tilltest --vendor Fly.io --purpose Hosting
aliasledger alias list --project tilltest --status active
aliasledger alias revoke tilltest.fly-io@aliases.example.com
aliasledger policy set --monthly-cap 300 --auto-approve-under 15
aliasledger policy set --project tilltest --monthly-cap 200 --currency USD --ttl-minutes 60 --require-trial-approval true
aliasledger policy list
aliasledger pending
aliasledger approve APR-001 --reason "Approved staging upgrade"
aliasledger deny APR-002 --reason "Wait until next month"
aliasledger summary --month 2026-12 --project tilltest
aliasledger trials --days 14
aliasledger ingest ./receipt.eml --project tilltest
aliasledger export --month 2026-12 --out ./tax-2026-12 --bom
aliasledger ui --port 4310
aliasledger mcp
```

All commands accept `--data-dir`; otherwise `ALIASLEDGER_DATA_DIR` or `~/.aliasledger` is used. Data commands accept `--json`. The long-running `ui` and `mcp` commands use their own output formats. `--help` and `--version` are available globally. Unknown options and missing values are errors.

| Command           | Additional options                                                                                                                                   |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `init`            | `--email`, `--domain`, `--mode plus\|domain`, `--currency`, `--monthly-cap`, `--auto-approve-under`, notification options below                      |
| `alias create`    | `--project`, `--vendor`, `--purpose`, `--notes`, `--mode`, `--force-new`                                                                             |
| `alias list`      | `--project`, `--status active\|revoked\|all`                                                                                                         |
| `policy set`      | `--project`, `--monthly-cap <amount\|none>`, `--auto-approve-under`, `--currency`, `--require-trial-approval true\|false`, `--ttl-minutes` (1–10080) |
| `pending`         | `--project`                                                                                                                                          |
| `approve`, `deny` | ID/reference positional argument, `--reason`                                                                                                         |
| `summary`         | `--month YYYY-MM`, `--project`                                                                                                                       |
| `trials`          | `--days` (1–365, default 7)                                                                                                                          |
| `ingest`          | `.eml`/`.json` positional path, `--project`                                                                                                          |
| `export`          | `--month` (default current UTC month), `--out`, `--project`, `--bom`                                                                                 |
| `ui`              | `--port`; only `--host 127.0.0.1` is accepted                                                                                                        |

CLI ingestion accepts an explicitly selected local file; MCP ingestion is confined to `inbox/`. Both require regular `.eml`/`.json` files no larger than 1 MiB. Copy files to `inbox/` yourself before using the MCP file tool. MIME attachments are not extracted automatically. Programmatically linked attachment files must live under `attachments/` to be exported.

Exports never overwrite existing bundle files. Use a new output directory for each export. The filenames are `receipts-YYYY-MM.csv`, `receipts-YYYY-MM.json`, and `summary-YYYY-MM.md`, with receipt-ID-prefixed attachment names. CSV text is formula-neutralized; JSON retains the original text. A bundle is a bookkeeping aid, not a tax filing or a verified financial statement.

## Accounting and approval rules

Amounts supplied through CLI/MCP are major currency units. Internal fields named `amountCents` store hundredths of the named currency for every currency, including JPY and KRW: 10000 KRW is stored as 1000000. No exchange-rate conversion is performed.

Each project has one policy currency. A policy with no project is the fallback for each project, not an account-wide shared cap. Requests in another currency are rejected until a matching project policy is configured. Summaries contain `byCurrency`; scalar totals and `currency` are null when more than one currency is present.

Summary `reservedCents` includes pending and unsettled approved requests; project `remainingCapCents` subtracts both paid and reserved amounts. The chart compares paid spend with the cap and labels reservations separately. Historical views use current policy settings and currently live pending requests, not an archived policy snapshot.

1. Pending requests expire after their TTL. Only a pending request can be approved or denied.
2. The cap includes paid receipts in the current UTC month, live pending requests, and unsettled approvals decided in that month.
3. Requests exceeding that commitment cap are denied. A positive auto-approve threshold is inclusive; zero disables automatic approval. Trials require review when configured.
4. Checks and state changes use SQLite write transactions. Manual approval rechecks the current cap and currency.
5. Record a billed purchase with its `approvalRef`, matching project, currency and amount. This settles its reservation once; a changed amount needs a new request. Without that link, a receipt and its approval conservatively both count toward the cap.

Approved reservations remain until settlement or the end of their decision month; pending TTL does not revoke an already approved request. An approval is for one purchase, not a recurring payment authorization. For a trial request, provide the expected conversion cost. Receipt rows with `billingCycle: trial` are estimates excluded from paid totals. Renewals are only listed when a date was recorded; there is no background reminder scheduler.

## Email limitations

The bounded parser handles nested multipart, base64, quoted-printable, encoded headers and HTML-only messages. Extraction uses heuristics, not vendor APIs. It can miss unfamiliar or localized layouts, refunds, multiple invoice totals, image-only invoices and ambiguous currencies. Review imported amounts and dates against the original email.

Project assignment uses an exactly issued recipient alias, an explicit fallback project, or `unassigned`. It does not guess project names from arbitrary email addresses. Dedupe hashes include recipient, sender, message ID, original date, subject and decoded body; identical undated payloads dedupe consistently, while edited or re-forwarded messages may become separate records. Verification codes are retained locally and may already be expired; their displayed expiry is an estimate.

## Notifications and privacy

Optional CLI initialization flags are `--webhook-url`, `--slack-webhook-url`, `--telegram-bot-token`, and `--telegram-chat-id`. Enter real credentials locally; do not put them in shared command transcripts or source files. Initialization JSON masks these settings.

Notifications transmit approval details to the configured provider. Channels run concurrently with a five-second request deadline, after the database commit. Failures return a generic delivery error and do not undo approval state. Alerts contain CLI instructions; there are no interactive Telegram/Slack approval buttons. Notification URLs require HTTPS, except explicit loopback HTTP for local integrations, and redirects are refused.

The SQLite database contains receipt data, verification codes and notification credentials in plaintext. New directories/files request private POSIX modes; on Windows access is governed by inherited ACLs. Protect the data directory and backups. Stop all AliasLedger processes before copying the directory for backup. The application has no telemetry or external UI assets; enabling notifications or the optional Worker explicitly sends selected data outside the machine.

The dashboard binds only to `127.0.0.1`, checks Host/Origin and requires a session request token for UI mutations. HTTP ingestion is disabled unless `ALIASLEDGER_INGEST_TOKEN` is set, then requires bearer authentication. These controls protect the browser boundary, not against other processes running as your user. Do not expose the full dashboard publicly.

For optional email forwarding, read the [Cloudflare Worker setup](templates/cloudflare-worker/README.md). It requires a verified destination and separately secured ingress; the Worker cannot directly reach your computer's loopback address.

## Local development checks

```sh
npm run typecheck
npm run build
npm test
npx playwright install chromium
npm run test:ui
npm audit
npm pack --dry-run
```

`npm test` and `npm pack` build first. Typechecking includes the Worker template. Browser tests run locally in headless Chromium. No GitHub Actions configuration is used. See [the audit report](https://github.com/dongjunkim-dotcom/aliasledger/blob/main/docs/AUDIT.md) for findings and verification limits.

To verify the installable package locally:

```sh
npm pack
npm install --prefix tmp-package-smoke --ignore-scripts ./aliasledger-0.1.0.tgz
node tests/fixtures/package-smoke.mjs tmp-package-smoke/node_modules/aliasledger
```

## License

MIT — Copyright (c) 2026 Kitewarp. See [LICENSE](LICENSE).
