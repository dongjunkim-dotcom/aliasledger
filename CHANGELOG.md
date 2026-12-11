# Changelog

All notable changes to AliasLedger are documented in this file.

## [0.1.0] - 2026-12-11

Initial public release of AliasLedger.

### Added

- Local SQLite ledger built on Node.js `node:sqlite` with WAL mode, foreign keys, and schema migrations.
- Project-scoped email alias management (`alias create`, `alias list`, `alias revoke`) supporting plus-addressing and custom catch-all domains, requiring explicit initialization or `--email`/`--domain` flags.
- Advisory spend approval gate (`policy set`, `policy list`, `pending`, `approve`, `deny`) with monthly caps, auto-approve thresholds, trial review rules, configurable settlement tolerance for taxed/FX receipts (default `+15%`), and optional webhook/Slack/Telegram alerts.
- IANA timezone support (`--timezone`) for accurate local-month budget boundaries and tax bundle exports.
- Stdio MCP server exposing 10 tools (`create_alias`, `list_aliases`, `revoke_alias`, `request_spend_approval`, `check_approval_status`, `record_receipt`, `ingest_email`, `get_spend_summary`, `list_upcoming_renewals`, `export_tax_bundle`).
- Bounded deterministic email parser supporting nested MIME, base64, quoted-printable, RFC 2047 headers, linear-time HTML stripping, multi-character currency prefixes (`CA$`, `A$`, `HK$`, `US$`, `CN¥`, `RMB`, and others), OTP extraction, and renewal/trial date extraction.
- Monthly tax bundle exporter writing formula-neutralized CSV, JSON, Markdown summaries, and contained attachment copies.
- Local loopback web dashboard (`aliasledger ui`) with separate CSRF and CSP nonce tokens, in-flight button locking, project spend vs cap chart, and mobile layout.
- Optional Cloudflare Email Routing Worker template under `templates/cloudflare-worker/`.
