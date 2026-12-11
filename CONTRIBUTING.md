# Contributing to AliasLedger

Contributions are welcome. Keep changes focused, verifiable, and aligned with AliasLedger's local-first, zero-native-dependency architecture.

## Requirements

- Node.js 22.13 or newer (Node.js 24 is the primary local test runtime)
- npm (on Windows PowerShell, use `npm.cmd` and `npx.cmd` if `.ps1` execution is restricted)
- Local Chromium via Playwright for browser UI tests (`npx playwright install chromium`)

## Local setup and verification

All builds, type checks, unit/integration tests, browser tests, dependency audits, and package checks run locally. This repository intentionally does not use GitHub Actions or remote CI workflows.

```sh
git clone https://github.com/dongjunkim-dotcom/aliasledger.git
cd aliasledger
npm ci
npm run typecheck
npm run build
npm test
npm run test:ui
npm audit
npm pack --dry-run
```

`npm run typecheck` checks the main TypeScript project, the Cloudflare Worker template, and the test suite. `npm test` builds first and runs the Vitest suite.

## Pull request guidelines

1. Keep pull requests scoped to one bug fix, hardening improvement, or feature.
2. Add regression tests for every bug fix, parser change, or security boundary change.
3. Run the full local verification sequence above before opening a pull request and summarize the results in the PR description.
4. Keep documentation accurate to the implemented CLI flags, MCP tool schemas, and accounting rules. Avoid unverified claims or marketing copy.
5. Never commit real credentials, tokens, `.eml` files containing personal data, local machine paths, or `.github/workflows/` files.
