# Optional owner setup

The CLI, MCP server and dashboard work locally. These integrations require separate accounts or infrastructure.

## Email routing

Follow the [Worker template guide](../templates/cloudflare-worker/README.md). Configure and verify the forwarding destination before enabling the catch-all rule. Changing alias mode only changes generated addresses; it does not configure DNS or routing.

## Spend notifications

Configure notification credentials through `aliasledger init`. Alerts contain the approval reference and CLI commands. The owner must still approve through the local CLI or dashboard. No provider integration has been deployed or live-tested as part of the repository audit.

## Publication

Before publishing a package, run the local checks in [README](../README.md#local-development-checks), inspect the tarball and install it into a temporary directory for CLI/MCP smoke testing. Publishing to npm, creating a GitHub Release, or submitting to MCP directories is a separate owner decision. None is performed by the launch audit.

## Backups and review

Keep backups of the data directory. Stop all writers before copying it, so the database and any WAL files remain consistent. Treat the backup as sensitive: it contains receipts, codes and configured notification credentials. Review imported financial data before using exports for bookkeeping.
