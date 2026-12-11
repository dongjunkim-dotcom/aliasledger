# Security Policy

## Scope and trust boundaries

AliasLedger is a local advisory spend gate, alias directory, and receipt ledger backed by SQLite. It is designed for a single developer running trusted MCP clients on a local workstation.

What AliasLedger enforces:

- Loopback-only web dashboard binding (`127.0.0.1`) with strict `Host` and `Origin` checks (`127.0.0.1` and `localhost` on the active port), `Sec-Fetch-Site` cross-site rejection, separate per-session CSRF and CSP `<script>` nonce tokens, and `X-Frame-Options: DENY`.
- Disabled HTTP ingestion by default; enabling `POST /api/ingest` requires `ALIASLEDGER_INGEST_TOKEN` and constant-time bearer comparison.
- Lexical and realpath containment checks on MCP file ingestion (`inbox/`), attachment exports (`attachments/`), and tax bundle exports (`exports/`), rejecting symlinks, path traversal, UNC paths, and drive-escape paths before filesystem access.
- Bounded 1 MiB email parsing with linear-time HTML stripping, 64 KiB extraction window, 2 KiB line caps, and anchored numeric patterns to prevent regex backtracking DoS.
- SQLite `BEGIN IMMEDIATE` write transactions for approval evaluation, cap checks, and single-use receipt settlement.
- Formula neutralization on exported CSV cells and HTML/Markdown escaping on rendered outputs.

What AliasLedger does not enforce:

- **Payment isolation**: AliasLedger does not hold payment cards or control vendor APIs. An agent with separate billing credentials or shell access can bypass an advisory spend gate.
- **Email provider routing**: Generating or revoking an alias updates only the local SQLite directory. Catch-all routing and delivery cancellation depend on your email provider.
- **Email authentication**: The parser does not verify SPF, DKIM, or DMARC. Treat ingested email bodies, links, and excerpts returned via MCP as untrusted data.
- **Local OS multi-user isolation**: The SQLite database stores receipt details, verification codes, and optional notification credentials in plaintext. New files request mode `0600` (`0700` for directories) on POSIX; on Windows, access follows inherited filesystem ACLs. Do not share the data directory or expose the dashboard beyond loopback.

## Supported versions

| Version | Supported |
| ------- | --------- |
| 0.1.x   | Yes       |

## Reporting a vulnerability

Report security issues privately through [GitHub Security Advisories](https://github.com/dongjunkim-dotcom/aliasledger/security/advisories/new) on this repository.

If a private advisory cannot be used, open a minimal issue on the [issue tracker](https://github.com/dongjunkim-dotcom/aliasledger/issues) without posting exploit payloads or private credentials and ask for a private channel.

Include:

- Affected component (CLI, MCP server, email parser, SQLite repository, local UI, or Cloudflare Worker template)
- Node.js version and operating system
- Reproduction steps or a minimal test case
- Expected vs actual behavior
