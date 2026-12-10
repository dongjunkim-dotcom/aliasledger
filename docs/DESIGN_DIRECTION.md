# Interface direction

- Product: a local approval queue and receipt ledger for project expenses.
- Character: quiet, exact, utilitarian.
- World: graphite ledger entries on neutral paper surfaces, with teal for selected actions.
- Moments: currency-specific spend rows and pending approval reference stamps.
- Signature: monospace approval references and tabular monetary figures.

The audit preserves the existing sections and palette. Spacing uses a 4px grid with small control nudges. Text uses system sans-serif and monospace fallbacks, weights 400–600, sentence case, and restrained semantic colors. There are no external fonts, emoji icons, gradients, decorative images or looping animation.

Currency totals remain separate, and the chart has a currency selector. Chart and table content scroll within cards on narrow screens. All controls have visible keyboard focus; the alias form has explicit accessible names. Failed requests appear in the status message instead of disappearing silently. The initial screen says Ledger until real data loads.

The method follows [unslop by @heydamir](https://github.com/heydamir/unslop), licensed CC BY 4.0. No skill text or visual assets are redistributed here.
