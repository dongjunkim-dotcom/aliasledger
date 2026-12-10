# AliasLedger UI Design Direction

Following the nine-pass Unslop method (credit: unslop by Damir Sokolovsky, CC BY 4.0).

## Five-line direction

- **Product.** A local spend approval gate, project email alias directory, and receipt ledger for solo builders overseeing AI agents.
- **Character.** Quiet, exacting, ledger-like.
- **World.** An accountant's desk book and a terminal workbench — graphite ink on neutral light paper surfaces with deep pine-teal as the single restrained accent.
- **Moments.** (1) The monthly spend-versus-cap ledger chart comparing each project's burn against its cap line on a quiet tabular grid, and (2) the pending spend gate queue showing cap impact and 1-click approve or deny actions.
- **Signature.** Monospace ledger reference stamps (`APR-001`, `FLY-88412`, `tilltest.fly@alias.kitewarp.dev`) paired with quiet status dots and keyboard shortcut keycaps.

## Pass decisions

1. **Spacing.** Strict 4px grid (`4, 8, 12, 16, 20, 24, 32`). Sidebar 248px wide with 16px padding and 36px navigation rows; content capped at 1440px with 24px to 32px edges; uniform 20px card padding.
2. **Color.** Light graphite neutral ramp (`#fafafa` page, `#ffffff` cards, `#f4f4f5` sidebar and raised controls, `rgba(23, 23, 23, 0.08)` hairlines, `#171717` primary ink, `#525252` secondary ink, `#737373` muted meta). Single accent `#0f766e` (`#ffffff` text contrast 5.4:1; `#0d5c56` ink on light contrast 7.6:1). Toned semantic colors (`#16a34a` positive, `#dc2626` negative, `#b45309` trial warning). Zero hue gradients, zero glows, zero blobs.
3. **Icons.** Minimalist Lucide-style inline SVGs at 16px with 1.5 stroke inheriting secondary or muted ink. Zero emojis.
4. **Copy.** Utilitarian sentence case throughout. Zero exclamation marks, zero trailing periods on headings/labels/buttons, real comparative deltas (`+34% vs last month`), zero hype words or badges.
5. **Type.** System/IBM Plex Sans for interface labels paired with monospace for currency figures, reference codes, dates, and email aliases. Weights 400 and 500 (600 only on the wordmark). Uniform `$XX.XX` currency format with `tabular-nums`. No italic and no negative tracking on small text.
6. **Layout.** Full-viewport desktop app shell (`248px` sidebar + fluid main pane). Top header 60px high with period title, month selector, and one primary action. Four compact numbers-only stat cards above an asymmetric 2:1 grid (wide spend-vs-cap chart beside narrower upcoming renewals list), followed by the pending approval gate and operational tables.
7. **Details.** Nested radii (`12px` cards, `8px` buttons/inputs/rows, `4px` keycaps). Flat single-ink geometric mark. Distinct row states for header, default, hover, revoked, and keyboard focus.
8. **Visuals.** Data-driven SVG spend-vs-cap ledger chart rendered in code from live SQLite records; zero filler graphics.
9. **Motion.** Single easing curve `cubic-bezier(0.22, 1, 0.36, 1)`, 140ms transitions limited to color, background-color, border-color, opacity, and transform. Zero looping animations and zero `transition: all`.
