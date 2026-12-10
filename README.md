# AliasLedger

Local-first MCP spend approval gate, project email alias directory, and receipt ledger for solo builders working with AI agents.

When coding agents sign up for infrastructure, register domains, top up API credits, or start trials across several side projects, accounts and charges scatter quickly. AliasLedger keeps all of it in one local SQLite file on your machine:

- **Project-scoped email aliases.** Issues deterministic aliases per project and vendor using either zero-setup plus-addressing (`you+tilltest-namecheap@gmail.com`) or your own catch-all domain (`tilltest.namecheap@yourdomain.com`).
- **Human-in-the-loop spend gate.** Evaluates agent purchase requests against per-project monthly budget caps and auto-approve thresholds. Requests under your threshold pass automatically; requests over the monthly cap are blocked; everything else waits for 1-click approval in the CLI, local dashboard, or optional webhook alert.
- **Local receipt, trial, and OTP ledger.** Parses `.eml` files or webhook payloads into structured receipts, tracks upcoming renewals and trial conversions with cancel links, extracts verification codes, and exports monthly tax bundles (CSV, JSON, Markdown summary, and organized attachment files).

## Requirements

- Node.js 22.5 or newer (Node.js 24 recommended). Uses the built-in `node:sqlite` driver with zero native C++ build steps.

## 60-second quickstart

No custom domain is required to start. Plus-addressing works with any existing email inbox.

```bash
git clone https://github.com/dongjunkim-dotcom/aliasledger.git
cd aliasledger
npm install
npm run build
```

Initialize your local ledger (stored in `~/.aliasledger` by default):

```bash
node dist/cli/index.js init \
  --email you@gmail.com \
  --monthly-cap 250 \
  --auto-approve-under 15
```

Issue an alias and inspect your ledger:

```bash
node dist/cli/index.js alias create --project tilltest --vendor Namecheap
# -> you+tilltest-namecheap@gmail.com
```

Or seed realistic sample data and open the local web dashboard on `127.0.0.1:4310`:

```bash
node dist/cli/index.js demo --data-dir ./.aliasledger-demo
node dist/cli/index.js ui --data-dir ./.aliasledger-demo
```

To install the `aliasledger` binary globally from a local clone:

```bash
npm link
```

## MCP client configuration

AliasLedger runs as a standard stdio MCP server via `aliasledger mcp` (or `node /path/to/aliasledger/dist/cli/index.js mcp`). Pass `--data-dir <path>` or set `ALIASLEDGER_DATA_DIR` to target a specific ledger directory.

### Claude Code

Add to `.mcp.json` in your repository or `~/.claude.json`:

```json
{
  "mcpServers": {
    "aliasledger": {
      "command": "aliasledger",
      "args": ["mcp"],
      "env": {
        "ALIASLEDGER_DATA_DIR": "/path/to/.aliasledger"
      }
    }
  }
}
```

### Cursor

Add to `.cursor/mcp.json`:

```json
{
  "mcpServers": {
    "aliasledger": {
      "command": "aliasledger",
      "args": ["mcp"]
    }
  }
}
```

### Codex

Add to `~/.codex/config.toml`:

```toml
[mcp_servers.aliasledger]
command = "aliasledger"
args = ["mcp"]
```

### Antigravity

Add to your MCP server configuration (`mcp_config.json`):

```json
{
  "mcpServers": {
    "aliasledger": {
      "command": "aliasledger",
      "args": ["mcp"]
    }
  }
}
```

## MCP tools

| Tool | Purpose |
| --- | --- |
| `create_alias` | Issue or reuse a project-scoped email alias (plus-addressing or custom domain) |
| `list_aliases` | List active or revoked aliases filtered by project |
| `revoke_alias` | Mark an alias as revoked by ID or address |
| `request_spend_approval` | Evaluate a purchase, upgrade, or trial against monthly caps and thresholds |
| `check_approval_status` | Poll the decision status of a spend request by ID or reference code (`APR-001`) |
| `record_receipt` | Record a purchase receipt, renewal date, trial end date, and cancel URL |
| `ingest_email` | Parse a raw `.eml` string, local file path, or JSON payload into receipts and OTP codes |
| `get_spend_summary` | Return monthly spend totals, previous-month delta, cap utilization, and vendor breakdown |
| `list_upcoming_renewals` | List trials converting and subscriptions renewing within N days |
| `export_tax_bundle` | Export monthly CSV, JSON, Markdown summary, and organized attachment files |

## CLI reference

```bash
# Setup
aliasledger init --email you@gmail.com --monthly-cap 250 --auto-approve-under 15
aliasledger init --domain yourdomain.com --mode domain

# Aliases
aliasledger alias create --project tilltest --vendor Fly.io --purpose "Hosting"
aliasledger alias list --project tilltest --status active
aliasledger alias revoke tilltest.fly-io@yourdomain.com

# Spend policies
aliasledger policy set --monthly-cap 300 --auto-approve-under 15
aliasledger policy set --project tilltest --monthly-cap 180 --auto-approve-under 20 --require-trial-approval true
aliasledger policy list

# Approvals
aliasledger pending
aliasledger approve APR-001 --reason "Approved staging upgrade"
aliasledger deny APR-002 --reason "Wait until next month"

# Reporting, ingestion, and export
aliasledger summary --month 2026-12 --project tilltest
aliasledger trials --days 14
aliasledger ingest ./receipt.eml --project tilltest
aliasledger export --month 2026-12 --out ./tax-2026-12 --bom

# Local dashboard and MCP server
aliasledger ui --port 4310
aliasledger mcp
```

Every CLI command accepts `--data-dir <path>` and `--json`.

## Policy evaluation rules

When an agent calls `request_spend_approval`:

1. Expired pending requests are marked `expired` automatically.
2. Current month spend for the project is summed from the local `receipts` table.
3. If `spent + requested > monthlyCap`, the request is immediately **denied** (`decisionMode: auto`) and an optional blocked-spend alert is dispatched.
4. If the request is a trial and `requireApprovalForTrials` is enabled, it is queued as **pending** regardless of amount.
5. If `requested <= autoApproveUnder`, the request is **approved** automatically (`decisionMode: auto`).
6. Otherwise, the request enters **pending** status, triggers any configured Telegram, Slack, or JSON webhook alert, and waits for `aliasledger approve <ref>` or a click in `aliasledger ui`.

## Optional notifications

Pass optional notification settings to `aliasledger init`:

```bash
aliasledger init \
  --webhook-url https://hooks.example.com/spend \
  --slack-webhook-url https://hooks.slack.com/services/... \
  --telegram-bot-token 123456:token \
  --telegram-chat-id 987654321
```

Notifications are no-ops when unconfigured and never block local policy decisions if a network request fails.

## Optional Cloudflare catch-all domain setup

When you want dedicated `<project>.<vendor>@yourdomain.com` addresses instead of plus-addressing, deploy the ready-to-use worker template in [templates/cloudflare-worker/](templates/cloudflare-worker/README.md). It forwards every incoming email to your personal inbox first and optionally posts structured payloads to your local AliasLedger `/api/ingest` endpoint.

## Privacy and security model

- **Local-first storage.** All aliases, policies, approvals, receipts, and extracted OTP codes stay in `~/.aliasledger/ledger.db` on your disk.
- **Loopback-only web UI.** `aliasledger ui` binds to `127.0.0.1` by default and requires zero external CDNs or telemetry calls.
- **Optional ingest auth.** If you expose `/api/ingest` through a private tunnel for Cloudflare Email Routing, set `ALIASLEDGER_INGEST_TOKEN` to require bearer-token authentication.
- **Idempotent ingestion.** Re-ingesting the same `.eml` file or webhook payload is deduplicated via SHA-256 content hashes.

## Development

```bash
npm run typecheck
npm run build
npm test
```

## License

MIT License — Copyright (c) 2026 Kitewarp. See [LICENSE](LICENSE).
