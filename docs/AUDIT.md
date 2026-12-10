# Launch audit

## Pre-edit verdict: e8c2024

**NO-GO.** All 35 tracked files were inspected, including source, tests, documentation, the Worker template, package metadata and lockfile. The existing tests cover happy paths; passing them is insufficient for public release.

| Severity | Finding before edits                                                                                                                                                                                |
| -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| High     | UI allows non-loopback binding, arbitrary Host headers and cross-origin mutations; ingest authentication is optional and uses ordinary string equality                                              |
| High     | Cancellation links accept active URL schemes; receipt and renewal dates enter HTML without escaping                                                                                                 |
| High     | Exports copy arbitrary stored attachment paths, follow symlinks and overwrite output files; CSV text is not formula-neutralized                                                                     |
| High     | Spend summaries and cap checks sum different currencies; approvals do not reserve budget, recheck caps on manual approval or transact checks with writes                                            |
| High     | CLI initialization prints notification credentials in JSON; notifier failures can echo secret URLs and have no deadline                                                                             |
| High     | Unbounded MCP/CLI file ingestion reads arbitrary files; structured email payloads lack runtime validation                                                                                           |
| High     | Dependency audit reports vulnerable Zod and development-only Vitest dependencies (four affected packages, including two critical development dependency findings)                                   |
| Medium   | MIME parser misses nested multipart, UTF-8 quoted-printable and encoded headers; money regex truncates ungrouped four-digit amounts and can select subtotal before total                            |
| Medium   | Undated email dedupe depends on ingestion minute and ignores body; message-ID-only dedupe collides across recipients; OTP rules accept postal/order context and reject legitimate year-shaped codes |
| Medium   | Trial conversion estimates count as paid spend; receipt timestamps, monetary ranges, currencies and alias/project relationships are insufficiently validated                                        |
| Medium   | Manual receipt dedupe can merge a trial estimate with a paid receipt; a receipt with different trial and renewal dates hides its second event                                                       |
| Medium   | Alias addresses can exceed RFC lengths or contain invalid email/domain input; project slug collisions silently merge projects; inferred aliases trust unrelated recipient domains                   |
| Medium   | Worker truncates MIME into misleading plain text, has no fetch deadline, can skip forwarding with missing configuration and logs raw errors                                                         |
| Medium   | New DB/config files inherit broad permissions; migration version checks race between processes; approval reference allocation races                                                                 |
| Medium   | Demo can reset a live ledger and overwrites configuration on an existing ledger; sample Anthropic receipt is attached to a Namecheap alias                                                          |
| Medium   | README overclaims universal plus-addressing, revocation, enforcement, local-only data, notification approval and supported Node versions; tunnel exposure guidance is incomplete                    |
| Low      | Summary runs several queries per project; redundant alias index; missing global charged-date and approval status/date indexes                                                                       |
| Low      | UI duplicates CSS, has an unused chart coordinate, missing input labels/focus treatment, hardcoded initial month, silent mutation/network errors and stale chart content                            |
| Low      | Package ships source maps without source, has no explicit exports or prepack build; tests depend on a separately built dist tree                                                                    |

Existing strengths: parameterized SQL, WAL and busy timeout, pending expiry, sequential transition checks, basic HTML escaping, a bounded HTTP body, forwarding before webhook processing, quiet neutral styling and no Actions configuration.

## UI direction

- Product: a local approval queue and receipt ledger for project expenses.
- Character: quiet, exact, utilitarian.
- World: graphite ledger entries on paper, retaining the existing teal accent.
- Moments: currency-specific spend rows and pending approval reference stamps.
- Signature: monospace approval references with tabular monetary figures.

Polish scope: preserve sections and palette; correct labels, focus, overflow, loading/error states and currency presentation. Unslop method credit: [@heydamir](https://github.com/heydamir/unslop), CC BY 4.0.

## Fixes, hardening and cleanup

- Restricted the UI to exact loopback Host/Origin checks, session mutation tokens, CSP and bounded JSON requests; HTTP ingest now requires a configured bearer token with timing-safe comparison. Unsafe cancellation schemes are rejected and historical values are rendered without active links.
- Confined MCP imports and exports, checked real paths and junctions, restricted attachment sources, neutralized CSV formula prefixes, escaped Markdown, prevented overwrites and removed absolute attachment paths from exported records. New POSIX files request private modes; Windows uses inherited ACLs.
- Made budget checks, requests, decisions, settlement and migrations transactional. Pending and approved reservations prevent concurrent overspending; each request must match the policy currency. Summaries group currencies and exclude trial estimates from paid totals. Receipts can settle an approved reservation exactly once.
- Added bounded recursive MIME decoding, UTF-8 quoted-printable/base64 and encoded-header handling, contextual OTP extraction, stable content-aware dedupe, stricter money/date validation and exact recipient assignment. Distinct trial/renewal events are retained.
- Validated and length-limited aliases, removed recipient-based project guessing, separated colliding names, and preserved reuse of replacement aliases. Demo initialization requires an explicit empty ledger and cannot reset existing data.
- Added notification deadlines, HTTPS/loopback validation, concurrent delivery and redacted errors after database commit. The Worker forwards first, then performs bounded authenticated ingestion with read/fetch deadlines and generic logs.
- Replaced per-project summary queries with grouped queries, added lookup indexes, removed a redundant index, cached currency validation, removed duplicate/unreachable branches and unused chart/CSS code, and deferred MCP loading for ordinary CLI commands.
- Updated dependency versions and package allowlists, removed shipped source maps, added explicit package exports and automatic local builds before tests/packing. Updated README, CLI guidance and Worker instructions to describe actual trust boundaries and limitations.
- Kept neutral UI styling; added currency selection, focus states, accessible form labels, visible request errors and estimated code expiry. Fixed mobile page overflow and kept reference/date columns unwrapped in horizontally scrolling tables.

## Post-audit launch verdict

**CONDITIONAL GO for public sharing as an early local advisory tool.** The identified release-blocking code issues are fixed and the local verification below passes. Do not present it as payment-provider enforcement, verified financial accounting, universal vendor email parsing, or a remotely hosted multi-user service.

Remaining validation limits:

- Automated and browser checks ran on Windows with Node 24.22.1; the installed package smoke also passed on Node 22.13.0. Native macOS/Linux execution and POSIX permission behavior were not exercised on this machine.
- Cloudflare deployment, live inbox delivery, external notification providers and each named agent client's UI configuration were not tested. The tests cover the Worker handler locally and exercise real MCP stdio transport.
- Email extraction remains heuristic, unsigned input is not authenticated as a vendor receipt, and financial records need owner review. There is no background renewal scheduler, provider-side alias revocation, persistent webhook retry queue or payment integration.
- The local database stores receipts, verification codes and configured credentials in plaintext. Protect its directory and backups; these boundaries do not isolate other processes running as the same user.

No GitHub Release, npm publication or MCP directory submission was performed. No GitHub Actions configuration was added.

## Local verification evidence

Checks ran locally on 2026-12-11 in the owner's timezone. The original baseline passed 10 tests in 7 files despite the findings above; the hardened suite passes 56 tests in 10 files plus one Chromium browser flow.

| Command                                                                                                                         | Result                                                                                                                                      |
| ------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm.cmd run typecheck`                                                                                                         | Pass; app, Worker template and TypeScript tests, zero errors                                                                                |
| `npm.cmd run build`                                                                                                             | Pass; clean TypeScript build                                                                                                                |
| `npm.cmd test`                                                                                                                  | 56 passed, 10 files; includes concurrent independent Node processes, migration, MIME, currency, state, filesystem, HTTP and MCP regressions |
| `npm.cmd run test:ui`                                                                                                           | 1 passed; desktop 1440px and mobile 390px, mutations, text/link safety, keyboard focus and no page overflow/errors                          |
| `npm.cmd audit --json`                                                                                                          | Zero vulnerabilities                                                                                                                        |
| `npm.cmd pack --dry-run --json`                                                                                                 | 46 allowed package files; no tests, screenshots, databases, maps, local configuration or Actions                                            |
| `npm.cmd pack --json --silent`                                                                                                  | Installable tarball: 65,831 bytes packed; 283,778 bytes unpacked; 46 files                                                                  |
| `npm.cmd install --prefix tmp-package-final --ignore-scripts --no-audit --no-fund ./aliasledger-0.1.0.tgz`                      | Pass; isolated local install                                                                                                                |
| `tmp-package-final/node_modules/.bin/aliasledger.cmd --version`                                                                 | `0.1.0`; Windows bin shim works                                                                                                             |
| Native ESM `import { ALIASLEDGER_VERSION } from 'aliasledger'` in the temporary install                                         | `0.1.0`; package exports resolve                                                                                                            |
| `node tests/fixtures/package-smoke.mjs tmp-package-final/node_modules/aliasledger`                                              | Pass; library, demo, summary, trials, export, live CLI UI, 10 MCP tools, invalid/missing inputs and clean JSON-RPC stdout                   |
| `npm.cmd exec --yes --package=node@22.13.0 -- node tests/fixtures/package-smoke.mjs tmp-package-final/node_modules/aliasledger` | Same packaged smoke passes on minimum supported Node; SQLite warning is stderr only                                                         |

The complete file manifest was inspected. Final source/diff checks exclude credentials, personal addresses and local machine paths; git attribution uses the requested public handle and GitHub noreply address. The hardened commit is pushed directly to `origin/main`; its exact SHA is recorded in the worker completion report because a commit cannot contain its own final hash.

Some ignored verification artifacts remain locally because automatic approval review rejected recursive cleanup of temporary test directories. They are excluded from Git and the package.
