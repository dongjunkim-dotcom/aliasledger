export function renderDashboardHtml(csrfToken = '', cspNonce = csrfToken): string {
  return String.raw`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>AliasLedger — Local Spend Gate and Receipt Ledger</title>
  <style>
    :root {
      --bg-sidebar: #f4f4f5;
      --bg-page: #fafafa;
      --bg-card: #ffffff;
      --bg-raised: #f4f4f5;
      --bg-hover: #ededf0;
      --border-hairline: rgba(23, 23, 23, 0.08);
      --border-strong: rgba(23, 23, 23, 0.14);
      --text-primary: #171717;
      --text-secondary: #525252;
      --text-muted: #686868;
      --accent: #0f766e;
      --accent-hover: #0d5c56;
      --accent-ink: #0d5c56;
      --accent-soft: rgba(15, 118, 110, 0.08);
      --positive: #15803d;
      --positive-soft: rgba(22, 163, 74, 0.09);
      --negative: #dc2626;
      --negative-soft: rgba(220, 38, 38, 0.09);
      --caution: #b45309;
      --caution-soft: rgba(180, 83, 9, 0.09);
      --shadow-sm: 0 1px 2px rgba(0, 0, 0, 0.04);
      --radius-card: 12px;
      --radius-control: 8px;
      --radius-keycap: 4px;
      --ease: cubic-bezier(0.22, 1, 0.36, 1);
      --font-sans: "IBM Plex Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      --font-mono: "IBM Plex Mono", "JetBrains Mono", "Cascadia Mono", ui-monospace, SFMono-Regular, Consolas, monospace;
    }

    *, *::before, *::after {
      box-sizing: border-box;
    }

    html, body {
      margin: 0;
      padding: 0;
      background-color: var(--bg-page);
      color: var(--text-primary);
      font-family: var(--font-sans);
      font-size: 14px;
      line-height: 20px;
      -webkit-font-smoothing: antialiased;
    }

    strong {
      font-weight: 500;
    }

    .app-shell {
      display: grid;
      grid-template-columns: 248px minmax(0, 1fr);
      min-height: 100vh;
    }

    /* Sidebar */
    .sidebar {
      background-color: var(--bg-sidebar);
      border-right: 1px solid var(--border-hairline);
      padding: 16px;
      display: flex;
      flex-direction: column;
      position: sticky;
      top: 0;
      height: 100vh;
    }

    .brand {
      display: flex;
      align-items: center;
      gap: 10px;
      height: 36px;
      padding: 0 8px;
      color: var(--text-primary);
      text-decoration: none;
    }

    .brand-mark {
      width: 20px;
      height: 20px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      color: var(--text-primary);
      flex-shrink: 0;
    }

    .brand-name {
      font-size: 16px;
      line-height: 1;
      font-weight: 600;
      letter-spacing: 0;
    }

    .nav-section-label {
      font-size: 12px;
      line-height: 16px;
      font-weight: 400;
      color: var(--text-muted);
      padding: 0 8px;
      margin: 24px 0 8px 0;
    }

    .nav-list {
      display: flex;
      flex-direction: column;
      gap: 4px;
      list-style: none;
      margin: 0;
      padding: 0;
    }

    .nav-item {
      gap: 8px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      height: 36px;
      padding: 0 8px;
      border-radius: var(--radius-control);
      color: var(--text-secondary);
      text-decoration: none;
      font-size: 14px;
      font-weight: 400;
      cursor: pointer;
      border: 1px solid transparent;
      background: transparent;
      width: 100%;
      text-align: left;
      transition: background-color 140ms var(--ease), color 140ms var(--ease), border-color 140ms var(--ease);
    }

    .nav-item:hover {
      background-color: var(--bg-hover);
      color: var(--text-primary);
    }

    .nav-item.active {
      background-color: var(--bg-card);
      color: var(--text-primary);
      font-weight: 500;
      border-color: var(--border-hairline);
      box-shadow: var(--shadow-sm);
    }

    .nav-item-left {
      display: flex;
      align-items: center;
      gap: 8px;
      min-width: 0;
    }

    .icon-box {
      width: 16px;
      height: 16px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      color: var(--text-muted);
      flex-shrink: 0;
    }

    .nav-item.active .icon-box {
      color: var(--accent-ink);
    }

    .nav-count {
      font-family: var(--font-mono);
      font-size: 12px;
      line-height: 16px;
      color: var(--text-muted);
      font-variant-numeric: tabular-nums;
    }

    .nav-count.accent {
      color: var(--accent-ink);
      font-weight: 500;
    }

    .sidebar-footer {
      margin-top: auto;
      padding-top: 16px;
      border-top: 1px solid var(--border-hairline);
      display: flex;
      flex-direction: column;
      gap: 8px;
    }

    .meta-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      font-size: 12px;
      line-height: 16px;
      color: var(--text-muted);
      padding: 0 4px;
    }

    .meta-mono {
      font-family: var(--font-mono);
      font-size: 12px;
      color: var(--text-secondary);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      max-width: 148px;
    }

    .status-dot {
      width: 6px;
      height: 6px;
      border-radius: 50%;
      display: inline-block;
      flex-shrink: 0;
    }

    .dot-active { background-color: var(--positive); }
    .dot-pending { background-color: var(--accent); }
    .dot-denied { background-color: var(--negative); }
    .dot-caution { background-color: var(--caution); }
    .dot-muted { background-color: var(--text-muted); }

    /* Main Content */
    .main {
      min-width: 0;
      padding: 24px 32px 48px 32px;
    }

    .main-inner {
      max-width: 1360px;
      margin: 0 auto;
      display: flex;
      flex-direction: column;
      gap: 24px;
    }

    /* Header */
    .topbar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 16px;
      min-height: 56px;
      padding-bottom: 16px;
      border-bottom: 1px solid var(--border-hairline);
    }

    .topbar-left {
      display: flex;
      flex-direction: column;
      gap: 4px;
    }

    .page-title {
      margin: 0;
      font-size: 28px;
      line-height: 32px;
      font-weight: 500;
      letter-spacing: -0.02em;
      color: var(--text-primary);
    }

    .page-subtitle {
      margin: 0;
      font-size: 13px;
      line-height: 20px;
      color: var(--text-secondary);
    }

    .topbar-actions {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
    }

    /* Controls */
    .btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 8px;
      height: 36px;
      padding: 0 16px;
      border-radius: var(--radius-control);
      font-family: var(--font-sans);
      font-size: 13px;
      line-height: 16px;
      font-weight: 500;
      cursor: pointer;
      border: 1px solid var(--border-hairline);
      background-color: var(--bg-card);
      color: var(--text-primary);
      transition: background-color 140ms var(--ease), border-color 140ms var(--ease), color 140ms var(--ease), transform 140ms var(--ease);
    }

    .btn:hover {
      background-color: var(--bg-raised);
      border-color: var(--border-strong);
    }

    .btn:active {
      transform: scale(0.98);
    }

    .btn:disabled {
      opacity: 0.55;
      cursor: not-allowed;
      pointer-events: none;
    }

    .fw-medium {
      font-weight: 500;
    }

    .text-secondary {
      color: var(--text-secondary);
    }

    .grid-span-all {
      grid-column: 1 / -1;
    }

    .subsection-divider {
      margin-top: 24px;
      padding-top: 16px;
      border-top: 1px solid var(--border-hairline);
    }

    .subsection-header {
      margin-bottom: 12px;
    }

    .subsection-title {
      font-size: 14px;
    }

    .swatch-accent { background: #0f766e; }
    .swatch-spend { background: #525252; }
    .swatch-cap { background: #d4d4d8; }

    button:focus-visible,
    a:focus-visible,
    .btn:focus-visible,
    .input:focus-visible,
    .select:focus-visible,
    .nav-item:focus-visible {
      outline: 2px solid var(--accent);
      outline-offset: 2px;
    }

    .btn-primary {
      background-color: var(--accent);
      border-color: var(--accent);
      color: #ffffff;
    }

    .btn-primary:hover {
      background-color: var(--accent-hover);
      border-color: var(--accent-hover);
      color: #ffffff;
    }

    .btn-sm {
      height: 32px;
      padding: 0 12px;
      font-size: 13px;
    }

    .btn-danger {
      color: var(--negative);
      border-color: rgba(220, 38, 38, 0.24);
      background-color: var(--bg-card);
    }

    .btn-danger:hover {
      background-color: var(--negative-soft);
      border-color: rgba(220, 38, 38, 0.4);
    }

    .input, .select {
      height: 36px;
      padding: 0 12px;
      border-radius: var(--radius-control);
      border: 1px solid var(--border-strong);
      background-color: var(--bg-card);
      color: var(--text-primary);
      font-family: var(--font-sans);
      font-size: 13px;
      line-height: 20px;
      transition: border-color 140ms var(--ease), background-color 140ms var(--ease);
    }

    .input-mono {
      font-family: var(--font-mono);
    }

    .keycap {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      min-width: 20px;
      height: 20px;
      padding: 0 4px;
      border-radius: var(--radius-keycap);
      border: 1px solid var(--border-strong);
      background-color: var(--bg-raised);
      color: var(--text-muted);
      font-family: var(--font-mono);
      font-size: 11px;
      line-height: 1;
    }

    /* Stat Row */
    .stats-grid {
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      gap: 16px;
    }

    .card {
      min-width: 0;
      background-color: var(--bg-card);
      border: 1px solid var(--border-hairline);
      border-radius: var(--radius-card);
      padding: 20px;
      box-shadow: var(--shadow-sm);
    }

    .stat-card {
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      min-height: 112px;
      gap: 12px;
    }

    .stat-label {
      font-size: 13px;
      line-height: 20px;
      color: var(--text-secondary);
      font-weight: 400;
    }

    .stat-value {
      font-family: var(--font-sans);
      font-size: 28px;
      line-height: 32px;
      font-weight: 500;
      font-variant-numeric: tabular-nums;
      color: var(--text-primary);
      letter-spacing: -0.02em;
    }

    .stat-value.accent {
      color: var(--accent-ink);
    }

    .stat-meta {
      font-size: 12px;
      line-height: 16px;
      color: var(--text-muted);
      font-variant-numeric: tabular-nums;
    }

    .stat-meta.positive { color: var(--positive); }
    .stat-meta.negative { color: var(--negative); }

    /* Asymmetric Content Grid */
    .primary-grid {
      display: grid;
      grid-template-columns: minmax(0, 2fr) minmax(300px, 1fr);
      gap: 16px;
      align-items: stretch;
    }

    .card-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      margin-bottom: 16px;
    }

    .card-title {
      margin: 0;
      font-size: 15px;
      line-height: 20px;
      font-weight: 500;
      color: var(--text-primary);
    }

    .card-meta {
      font-family: var(--font-mono);
      font-size: 12px;
      line-height: 16px;
      color: var(--text-muted);
      font-variant-numeric: tabular-nums;
    }

    .chart-wrap { overflow-x: auto; }
    .chart-wrap svg { min-width: 640px; }
    .stat-value { overflow-wrap: anywhere; }
    .approval-actions { flex-wrap: wrap; }
    .renewal-top { flex-wrap: wrap; }

    /* Spend vs Cap Chart */
    .chart-card {
      display: flex;
      flex-direction: column;
    }

    .chart-wrap {
      width: 100%;
      flex: 1;
      display: flex;
      flex-direction: column;
      justify-content: center;
      min-height: 200px;
    }

    .vendor-strip {
      margin-top: 16px;
      padding-top: 16px;
      border-top: 1px solid var(--border-hairline);
    }

    .vendor-strip-label {
      font-size: 12px;
      line-height: 16px;
      color: var(--text-muted);
      margin-bottom: 12px;
    }

    .vendor-chips {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(148px, 1fr));
      gap: 8px;
    }

    .vendor-cell {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 8px 12px;
      border-radius: var(--radius-control);
      background-color: var(--bg-raised);
      border: 1px solid var(--border-hairline);
      font-size: 13px;
      line-height: 16px;
    }

    .vendor-cell-name {
      color: var(--text-secondary);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .vendor-cell-amt {
      font-family: var(--font-sans);
      font-variant-numeric: tabular-nums;
      font-weight: 500;
      color: var(--text-primary);
      flex-shrink: 0;
    }

    .month-stepper {
      display: inline-flex;
      align-items: center;
      height: 36px;
      border: 1px solid var(--border-hairline);
      border-radius: var(--radius-control);
      background-color: var(--bg-card);
      overflow: hidden;
    }

    .month-step-btn {
      width: 32px;
      height: 34px;
      border: none;
      background: transparent;
      color: var(--text-secondary);
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      transition: background-color 140ms var(--ease), color 140ms var(--ease);
    }

    .month-step-btn:hover {
      background-color: var(--bg-raised);
      color: var(--text-primary);
    }

    .month-step-value {
      font-family: var(--font-mono);
      font-size: 13px;
      line-height: 16px;
      font-variant-numeric: tabular-nums;
      color: var(--text-primary);
      padding: 0 12px;
      border-left: 1px solid var(--border-hairline);
      border-right: 1px solid var(--border-hairline);
      height: 34px;
      display: inline-flex;
      align-items: center;
    }

    .chart-legend {
      display: flex;
      align-items: center;
      gap: 16px;
      font-size: 12px;
      color: var(--text-muted);
      margin-bottom: 12px;
    }

    .legend-item {
      display: inline-flex;
      align-items: center;
      gap: 6px;
    }

    .legend-swatch {
      width: 10px;
      height: 10px;
      border-radius: 2px;
      display: inline-block;
    }

    /* Renewals List */
    .renewal-list {
      display: flex;
      flex-direction: column;
      gap: 8px;
    }

    .renewal-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 12px;
      border-radius: var(--radius-control);
      background-color: var(--bg-raised);
      border: 1px solid var(--border-hairline);
    }

    .renewal-main {
      min-width: 0;
      display: flex;
      flex-direction: column;
      gap: 4px;
    }

    .renewal-top {
      display: flex;
      align-items: center;
      gap: 8px;
    }

    .renewal-vendor {
      font-weight: 500;
      color: var(--text-primary);
    }

    .renewal-sub {
      font-size: 12px;
      line-height: 16px;
      color: var(--text-secondary);
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
    }

    .renewal-right {
      display: flex;
      flex-direction: column;
      align-items: flex-end;
      gap: 4px;
      flex-shrink: 0;
    }

    .amount-mono {
      font-family: var(--font-mono);
      font-variant-numeric: tabular-nums;
      font-weight: 500;
      color: var(--text-primary);
    }

    .link-quiet {
      font-size: 12px;
      color: var(--accent-ink);
      text-decoration: none;
    }

    .link-quiet:hover {
      text-decoration: underline;
    }

    /* Pending Approvals Gate */
    .approval-list {
      display: flex;
      flex-direction: column;
      gap: 12px;
    }

    .approval-slip {
      display: grid;
      grid-template-columns: minmax(0, 1fr) auto;
      gap: 16px;
      align-items: center;
      padding: 16px;
      border-radius: var(--radius-control);
      border: 1px solid var(--border-strong);
      background-color: var(--bg-page);
    }

    .approval-head {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
      margin-bottom: 4px;
    }

    .ref-stamp {
      font-family: var(--font-mono);
      font-size: 12px;
      line-height: 16px;
      color: var(--accent-ink);
      background-color: var(--accent-soft);
      padding: 2px 6px;
      border-radius: var(--radius-keycap);
      font-weight: 500;
    }

    .approval-desc {
      margin: 4px 0 8px 0;
      color: var(--text-secondary);
      font-size: 13px;
      line-height: 20px;
    }

    .approval-meta {
      display: flex;
      align-items: center;
      gap: 16px;
      flex-wrap: wrap;
      font-family: var(--font-mono);
      font-size: 12px;
      line-height: 16px;
      color: var(--text-muted);
      font-variant-numeric: tabular-nums;
    }

    .approval-actions {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-shrink: 0;
    }

    .approval-amount-block {
      text-align: right;
      margin-right: 8px;
    }

    .approval-amount {
      font-family: var(--font-sans);
      font-size: 18px;
      line-height: 24px;
      font-weight: 500;
      font-variant-numeric: tabular-nums;
      color: var(--text-primary);
    }

    .approval-cycle {
      font-size: 12px;
      line-height: 16px;
      color: var(--text-muted);
    }

    /* Tables */
    .toolbar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      flex-wrap: wrap;
      margin-bottom: 16px;
    }

    .toolbar-group {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
    }

    .table-wrap {
      overflow-x: auto;
    }

    table {
      width: 100%;
      min-width: 720px;
      border-collapse: collapse;
      font-size: 13px;
      line-height: 20px;
    }

    th {
      text-align: left;
      font-weight: 500;
      font-size: 12px;
      line-height: 16px;
      color: var(--text-muted);
      padding: 8px 12px;
      border-bottom: 1px solid var(--border-strong);
      white-space: nowrap;
    }

    th.num, td.num {
      text-align: right;
      font-family: var(--font-mono);
      font-variant-numeric: tabular-nums;
    }

    td {
      padding: 12px;
      border-bottom: 1px solid var(--border-hairline);
      color: var(--text-primary);
      vertical-align: middle;
    }

    tbody tr {
      transition: background-color 140ms var(--ease);
    }

    tbody tr:hover {
      background-color: var(--bg-page);
    }

    tbody tr:last-child td {
      border-bottom: none;
    }

    tr.row-muted td {
      color: var(--text-muted);
    }

    .mono-cell {
      font-family: var(--font-mono);
      font-size: 12px;
      color: var(--text-secondary);
      white-space: nowrap;
    }

    .status-inline {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      font-size: 12px;
      line-height: 16px;
      color: var(--text-secondary);
    }

    /* Inline Form */
    .inline-form {
      display: none;
      grid-template-columns: repeat(4, minmax(0, 1fr)) auto;
      gap: 8px;
      padding: 12px;
      margin-bottom: 16px;
      border-radius: var(--radius-control);
      background-color: var(--bg-raised);
      border: 1px solid var(--border-hairline);
    }

    .inline-form.open {
      display: grid;
    }

    /* OTP Strip */
    .otp-grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
      gap: 12px;
    }

    .otp-card {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 12px 16px;
      border-radius: var(--radius-control);
      background-color: var(--bg-raised);
      border: 1px solid var(--border-hairline);
    }

    .otp-code {
      font-family: var(--font-mono);
      font-size: 20px;
      line-height: 24px;
      font-weight: 500;
      letter-spacing: 0.08em;
      font-variant-numeric: tabular-nums;
      color: var(--text-primary);
    }

    /* Empty state */
    .empty-state {
      padding: 24px 16px;
      text-align: center;
      color: var(--text-muted);
      font-size: 13px;
    }

    /* Toast */
    .toast {
      position: fixed;
      right: 24px;
      bottom: 24px;
      background-color: var(--text-primary);
      color: #ffffff;
      padding: 12px 16px;
      border-radius: var(--radius-control);
      font-size: 13px;
      line-height: 20px;
      opacity: 0;
      transform: translateY(8px);
      pointer-events: none;
      transition: opacity 180ms var(--ease), transform 180ms var(--ease);
      max-width: 420px;
      z-index: 40;
    }

    .toast.visible {
      opacity: 1;
      transform: translateY(0);
    }

    .section-hidden {
      display: none;
    }

    @media (max-width: 1024px) {
      .app-shell {
        grid-template-columns: 1fr;
      }
      .sidebar {
        position: static;
        height: auto;
        border-right: none;
        border-bottom: 1px solid var(--border-hairline);
      }
      .nav-list {
        flex-direction: row;
        flex-wrap: wrap;
      }
      .nav-item {
        width: auto;
      }
      .sidebar-footer {
        display: none;
      }
      .main {
        padding: 20px 16px 40px 16px;
      }
      .stats-grid {
        grid-template-columns: repeat(2, minmax(0, 1fr));
      }
      .primary-grid {
        grid-template-columns: minmax(0, 1fr);
      }
      .approval-slip {
        grid-template-columns: 1fr;
      }
      .inline-form {
        grid-template-columns: 1fr;
      }
    }

    @media (prefers-reduced-motion: reduce) { * { transition: none; } }

    @media (max-width: 600px) {
      .topbar, .card-header { align-items: flex-start; flex-direction: column; }
      .chart-wrap { max-width: 100%; }
      .stats-grid {
        grid-template-columns: 1fr;
      }
    }
  </style>
</head>
<body>
  <div class="app-shell">
    <aside class="sidebar" aria-label="Primary navigation">
      <a href="#overview" class="brand" data-view="overview">
        <span class="brand-mark" aria-hidden="true">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">
            <rect x="3" y="4" width="18" height="16" rx="2" />
            <line x1="9" y1="4" x2="9" y2="20" />
            <line x1="13" y1="10" x2="17" y2="10" />
            <line x1="13" y1="14" x2="17" y2="14" />
          </svg>
        </span>
        <span class="brand-name">AliasLedger</span>
      </a>

      <div class="nav-section-label">Ledger</div>
      <ul class="nav-list">
        <li>
          <button type="button" class="nav-item active" data-view="overview">
            <span class="nav-item-left">
              <span class="icon-box" aria-hidden="true">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="9" rx="1"/><rect x="14" y="3" width="7" height="5" rx="1"/><rect x="14" y="12" width="7" height="9" rx="1"/><rect x="3" y="16" width="7" height="5" rx="1"/></svg>
              </span>
              <span>Overview</span>
            </span>
          </button>
        </li>
        <li>
          <button type="button" class="nav-item" data-view="approvals">
            <span class="nav-item-left">
              <span class="icon-box" aria-hidden="true">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/></svg>
              </span>
              <span>Spend gate</span>
            </span>
            <span class="nav-count accent" id="nav-pending-count">0</span>
          </button>
        </li>
        <li>
          <button type="button" class="nav-item" data-view="aliases">
            <span class="nav-item-left">
              <span class="icon-box" aria-hidden="true">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="4" width="20" height="16" rx="2"/><path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7"/></svg>
              </span>
              <span>Project aliases</span>
            </span>
            <span class="nav-count" id="nav-alias-count">0</span>
          </button>
        </li>
        <li>
          <button type="button" class="nav-item" data-view="receipts">
            <span class="nav-item-left">
              <span class="icon-box" aria-hidden="true">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M4 2v20l2-1 2 1 2-1 2 1 2-1 2 1 2-1 2 1V2l-2 1-2-1-2 1-2-1-2 1-2-1-2 1Z"/><path d="M8 7h8"/><path d="M8 11h8"/><path d="M8 15h5"/></svg>
              </span>
              <span>Receipts</span>
            </span>
            <span class="nav-count" id="nav-receipt-count">0</span>
          </button>
        </li>
        <li>
          <button type="button" class="nav-item" data-view="policies">
            <span class="nav-item-left">
              <span class="icon-box" aria-hidden="true">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><line x1="4" y1="21" x2="4" y2="14"/><line x1="4" y1="10" x2="4" y2="3"/><line x1="12" y1="21" x2="12" y2="12"/><line x1="12" y1="8" x2="12" y2="3"/><line x1="20" y1="21" x2="20" y2="16"/><line x1="20" y1="12" x2="20" y2="3"/><line x1="1" y1="14" x2="7" y2="14"/><line x1="9" y1="8" x2="15" y2="8"/><line x1="17" y1="16" x2="23" y2="16"/></svg>
              </span>
              <span>Policies</span>
            </span>
          </button>
        </li>
      </ul>

      <div class="sidebar-footer">
        <div class="meta-row">
          <span>Host</span>
          <span class="meta-mono">127.0.0.1</span>
        </div>
        <div class="meta-row">
          <span>Alias mode</span>
          <span class="meta-mono" id="meta-alias-mode">plus</span>
        </div>
        <div class="meta-row">
          <span>Shortcuts</span>
          <span><kbd class="keycap">/</kbd> <kbd class="keycap">E</kbd></span>
        </div>
      </div>
    </aside>

    <main class="main">
      <div class="main-inner">
        <header class="topbar">
          <div class="topbar-left">
            <h1 class="page-title" id="page-title">Ledger</h1>
            <p class="page-subtitle" id="page-subtitle">Local spend gate, project aliases, and receipt ledger</p>
          </div>
          <div class="topbar-actions">
            <div class="month-stepper" role="group" aria-label="Reporting month">
              <button type="button" class="month-step-btn" id="month-prev-btn" aria-label="Previous month">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="m15 18-6-6 6-6"/></svg>
              </button>
              <span class="month-step-value" id="month-display">—</span>
              <button type="button" class="month-step-btn" id="month-next-btn" aria-label="Next month">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="m9 18 6-6-6-6"/></svg>
              </button>
            </div>
            <button type="button" class="btn" id="refresh-btn">Refresh</button>
            <button type="button" class="btn btn-primary" id="export-btn">Export tax bundle</button>
          </div>
        </header>

        <!-- Stat Row (Numbers only, equal height) -->
        <section class="stats-grid" id="section-stats" aria-label="Monthly metrics">
          <div class="card stat-card">
            <div class="stat-label">Monthly spend</div>
            <div class="stat-value" id="stat-spend">$0.00</div>
            <div class="stat-meta" id="stat-spend-delta">No change vs last month</div>
          </div>
          <div class="card stat-card">
            <div class="stat-label">Pending approvals</div>
            <div class="stat-value accent" id="stat-pending">0</div>
            <div class="stat-meta" id="stat-pending-amount">$0.00 waiting review</div>
          </div>
          <div class="card stat-card">
            <div class="stat-label">Upcoming renewals</div>
            <div class="stat-value" id="stat-renewals">0</div>
            <div class="stat-meta" id="stat-renewals-meta">Next 14 days</div>
          </div>
          <div class="card stat-card">
            <div class="stat-label">Active aliases</div>
            <div class="stat-value" id="stat-aliases">0</div>
            <div class="stat-meta" id="stat-aliases-meta">Across 0 projects</div>
          </div>
        </section>

        <!-- Primary Asymmetric Row: Chart (2fr) + Renewals (1fr) -->
        <section class="primary-grid" id="section-primary">
          <div class="card chart-card">
            <div class="card-header">
              <h2 class="card-title">Project spend vs monthly cap</h2>
              <div class="toolbar-group"><select class="select" id="reporting-currency" aria-label="Chart currency"></select><span class="card-meta" id="chart-cap-meta"></span></div>
            </div>
            <div class="chart-legend">
              <span class="legend-item"><span class="legend-swatch swatch-accent"></span>Highest utilization</span>
              <span class="legend-item"><span class="legend-swatch swatch-spend"></span>Monthly spend</span>
              <span class="legend-item"><span class="legend-swatch swatch-cap"></span>Unspent cap</span>
            </div>
            <div class="chart-wrap" id="spend-chart"></div>
            <div class="vendor-strip">
              <div class="vendor-strip-label">Top vendors this month</div>
              <div class="vendor-chips" id="vendor-strip-grid"></div>
            </div>
          </div>

          <div class="card">
            <div class="card-header">
              <h2 class="card-title">Upcoming trials and renewals</h2>
              <span class="card-meta">14-day window</span>
            </div>
            <div class="renewal-list" id="renewals-list"></div>
          </div>
        </section>

        <!-- Pending Approvals Gate -->
        <section class="card" id="section-approvals">
          <div class="card-header">
            <h2 class="card-title">Pending spend approvals</h2>
            <span class="card-meta" id="approvals-meta">0 awaiting decision</span>
          </div>
          <div class="approval-list" id="pending-approvals-list"></div>

          <div id="recent-decisions-wrap" class="subsection-divider">
            <div class="card-header subsection-header">
              <h3 class="card-title subsection-title">Recent gate decisions</h3>
              <span class="card-meta">Audit log</span>
            </div>
            <div class="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Ref</th>
                    <th>Project</th>
                    <th>Vendor</th>
                    <th>Status</th>
                    <th>Reason</th>
                    <th class="num">Amount</th>
                  </tr>
                </thead>
                <tbody id="decisions-tbody"></tbody>
              </table>
            </div>
          </div>
        </section>

        <!-- Project Aliases -->
        <section class="card" id="section-aliases">
          <div class="toolbar">
            <div>
              <h2 class="card-title">Project email aliases</h2>
            </div>
            <div class="toolbar-group">
              <input id="alias-search" class="input" type="search" placeholder="Search aliases" aria-label="Search aliases" />
              <select id="alias-project-filter" class="select" aria-label="Filter by project">
                <option value="">All projects</option>
              </select>
              <button type="button" class="btn" id="toggle-alias-form-btn">New alias</button>
            </div>
          </div>

          <form id="create-alias-form" class="inline-form">
            <input id="new-alias-project" aria-label="Project" maxlength="120" class="input" type="text" placeholder="Project (e.g. tilltest)" required />
            <input id="new-alias-vendor" aria-label="Vendor" maxlength="120" class="input" type="text" placeholder="Vendor (e.g. Stripe)" required />
            <input id="new-alias-purpose" aria-label="Purpose" class="input" type="text" placeholder="Purpose (optional)" />
            <select id="new-alias-mode" class="select" aria-label="Alias mode">
              <option value="">Default mode</option>
              <option value="plus">Plus addressing</option>
              <option value="domain">Custom domain</option>
            </select>
            <button type="submit" class="btn btn-primary">Issue alias</button>
          </form>

          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Project</th>
                  <th>Vendor</th>
                  <th>Address</th>
                  <th>Mode</th>
                  <th>Status</th>
                  <th class="num">Action</th>
                </tr>
              </thead>
              <tbody id="aliases-tbody"></tbody>
            </table>
          </div>
        </section>

        <!-- Receipts and Recent OTPs -->
        <section class="card" id="section-receipts">
          <div class="card-header">
            <h2 class="card-title">Receipts</h2>
            <span class="card-meta" id="receipts-meta">0 recorded</span>
          </div>
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Project</th>
                  <th>Vendor</th>
                  <th>Cycle</th>
                  <th>Invoice</th>
                  <th>Description</th>
                  <th class="num">Amount</th>
                </tr>
              </thead>
              <tbody id="receipts-tbody"></tbody>
            </table>
          </div>

          <div class="subsection-divider">
            <div class="card-header subsection-header">
              <h3 class="card-title subsection-title">Recent verification codes</h3>
              <span class="card-meta">Extracted from ingested emails</span>
            </div>
            <div class="otp-grid" id="otps-grid"></div>
          </div>
        </section>

        <!-- Policies -->
        <section class="card section-hidden" id="section-policies">
          <div class="card-header">
            <h2 class="card-title">Spend policies</h2>
            <span class="card-meta">Managed via CLI</span>
          </div>
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Scope</th>
                  <th class="num">Monthly cap</th>
                  <th class="num">Auto-approve under</th>
                  <th>Trials</th>
                  <th class="num">Approval TTL</th>
                </tr>
              </thead>
              <tbody id="policies-tbody"></tbody>
            </table>
          </div>
        </section>
      </div>
    </main>
  </div>

  <div class="toast" id="toast" role="status" aria-live="polite"></div>

  <script nonce="${cspNonce}">
    (function () {
      async function request(url, options = {}) {
        const res = await fetch(url, {...options, headers: {...options.headers,
          'content-type': 'application/json', 'x-aliasledger-csrf': '${csrfToken}'}});
        if (!res.ok) {
          const error = await res.json().catch(() => ({}));
          throw new Error(error.error || 'Request failed');
        }
        return res;
      }
      window.addEventListener('unhandledrejection', (event) => {
        event.preventDefault();
        showToast(event.reason?.message || 'Request failed');
      });
      const state = {
        view: 'overview',
        month: '',
        data: null,
        aliasQuery: '',
        aliasProject: '',
        currency: '',
      };

      const el = (id) => document.getElementById(id);

      function showToast(message) {
        const t = el('toast');
        t.textContent = message;
        t.classList.add('visible');
        clearTimeout(showToast._timer);
        showToast._timer = setTimeout(() => t.classList.remove('visible'), 3200);
      }

      function escapeHtml(str) {
        return String(str ?? '')
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;')
          .replace(/"/g, '&quot;')
          .replace(/'/g, '&#39;');
      }

      function formatMoney(cents, currency) {
        const code = (currency || 'USD').toUpperCase();
        const sign = cents < 0 ? '-' : '';
        const abs = Math.abs(cents);
        const sym = code === 'USD' ? '$' : code === 'EUR' ? '€' : code === 'GBP' ? '£' : code === 'JPY' ? '¥' : code === 'KRW' ? '₩' : code + ' ';
        if ((code === 'JPY' || code === 'KRW' || code === 'VND') && abs % 100 === 0) {
          return sign + sym + Math.round(abs / 100).toLocaleString('en-US');
        }
        return sign + sym + (abs / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      }

      function shortDate(iso) {
        if (!iso) return '—';
        return escapeHtml(String(iso).slice(0, 10));
      }

      function formatExpiryUtc(iso) {
        if (!iso) return '—';
        const todayUtc = new Date().toISOString().slice(0, 10);
        const day = String(iso).slice(0, 10);
        const time = String(iso).slice(11, 16);
        return (day !== todayUtc ? day + ' ' : '') + time + ' UTC';
      }

      function safeLink(value) {
        try { const url = new URL(value); return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password ? url.href : ''; }
        catch { return ''; }
      }

      function formatCycle(cycle) {
        if (cycle === 'one_time') return 'One-time';
        if (cycle === 'monthly') return 'Monthly';
        if (cycle === 'yearly') return 'Yearly';
        if (cycle === 'trial') return 'Trial';
        return cycle;
      }

      function setView(view) {
        state.view = view;
        document.querySelectorAll('.nav-item').forEach((btn) => {
          btn.classList.toggle('active', btn.dataset.view === view);
        });

        const showAll = view === 'overview';
        el('section-stats').classList.toggle('section-hidden', !showAll);
        el('section-primary').classList.toggle('section-hidden', !showAll);
        el('section-approvals').classList.toggle('section-hidden', !(showAll || view === 'approvals'));
        el('section-aliases').classList.toggle('section-hidden', !(showAll || view === 'aliases'));
        el('section-receipts').classList.toggle('section-hidden', !(showAll || view === 'receipts'));
        el('section-policies').classList.toggle('section-hidden', view !== 'policies');
      }

      function renderChart(summary) {
        const container = el('spend-chart');
        const currency = state.currency;
        const projects = (summary.byProject || []).filter(p => p.currency === currency);
        el('vendor-strip-grid').innerHTML = '';
        if (projects.length === 0) {
          container.innerHTML = '<div class="empty-state">No project spend recorded for this month</div>';
          return;
        }

        let maxVal = 1000;
        let topIdx = 0;
        let topUtil = -1;
        projects.forEach((p, idx) => {
          const cap = p.monthlyCapCents || 0;
          maxVal = Math.max(maxVal, p.spentCents, cap);
          const util = p.utilizationPercent != null ? p.utilizationPercent : (p.spentCents > 0 ? 1 : 0);
          if (util > topUtil) {
            topUtil = util;
            topIdx = idx;
          }
        });

        const rowHeight = 52;
        const topPad = 12;
        const bottomPad = 24;
        const svgHeight = topPad + projects.length * rowHeight + bottomPad;
        const labelX = 0;
        const barX = 112;
        const barMaxW = 380;
        const viewW = 640;

        const gridTicks = [0, 0.25, 0.5, 0.75, 1];
        let gridSvg = '';
        gridTicks.forEach((t) => {
          const gx = barX + t * barMaxW;
          const val = Math.round((maxVal * t) / 100) * 100;
          gridSvg += '<line x1="' + gx.toFixed(1) + '" y1="0" x2="' + gx.toFixed(1) + '" y2="' + (svgHeight - bottomPad) + '" stroke="rgba(23,23,23,0.07)" stroke-width="1" />';
          gridSvg += '<text x="' + gx.toFixed(1) + '" y="' + (svgHeight - 6) + '" text-anchor="middle" fill="#737373" font-family="var(--font-mono)" font-size="11">' + escapeHtml(formatMoney(val, currency)) + '</text>';
        });

        let rowsSvg = '';
        projects.forEach((p, idx) => {
          const y = topPad + idx * rowHeight;
          const cap = p.monthlyCapCents;
          const capW = cap != null ? Math.max(2, (cap / maxVal) * barMaxW) : barMaxW;
          const spentW = p.spentCents > 0 ? Math.max(4, (p.spentCents / maxVal) * barMaxW) : 0;
          const fill = idx === topIdx ? '#0f766e' : '#525252';
          const utilText = p.utilizationPercent != null ? p.utilizationPercent.toFixed(0) + '% of cap' : 'No cap';

          const projectLabel = p.projectName.length > 15 ? p.projectName.slice(0, 14) + '…' : p.projectName;
          rowsSvg += '<text x="' + labelX + '" y="' + (y + 16) + '" fill="#171717" font-size="13" font-weight="500"><title>' + escapeHtml(p.projectName) + '</title>' + escapeHtml(projectLabel) + '</text>';
          rowsSvg += '<text x="' + labelX + '" y="' + (y + 32) + '" fill="#737373" font-family="var(--font-mono)" font-size="11">' + escapeHtml(utilText) + '</text>';

          if (cap != null) {
            rowsSvg += '<rect x="' + barX + '" y="' + (y + 8) + '" width="' + capW.toFixed(1) + '" height="18" rx="4" fill="#e4e4e7" />';
            rowsSvg += '<line x1="' + (barX + capW).toFixed(1) + '" y1="' + (y + 4) + '" x2="' + (barX + capW).toFixed(1) + '" y2="' + (y + 30) + '" stroke="#737373" stroke-width="1.5" stroke-dasharray="2 2" />';
          }
          if (spentW > 0) {
            rowsSvg += '<rect x="' + barX + '" y="' + (y + 8) + '" width="' + Math.min(spentW, barMaxW).toFixed(1) + '" height="18" rx="4" fill="' + fill + '" />';
          }

          rowsSvg += '<text x="' + (viewW - 4) + '" y="' + (y + 16) + '" text-anchor="end" fill="#171717" font-family="var(--font-mono)" font-size="13" font-weight="500">' + escapeHtml(formatMoney(p.spentCents, p.currency)) + '</text>';
          if (cap != null) {
            rowsSvg += '<text x="' + (viewW - 4) + '" y="' + (y + 32) + '" text-anchor="end" fill="#737373" font-family="var(--font-mono)" font-size="11">Cap ' + escapeHtml(formatMoney(cap, p.currency)) + '</text>';
          }
        });

        container.innerHTML =
          '<svg viewBox="0 0 ' + viewW + ' ' + svgHeight + '" width="100%" height="' + svgHeight + '" role="img" aria-label="Monthly spend by project compared against budget cap">' +
          gridSvg + rowsSvg + '</svg>';

        const vendorGrid = el('vendor-strip-grid');
        const vendors = (summary.byVendor || []).filter(v => v.currency === currency).slice(0, 6);
        if (vendors.length === 0) {
          vendorGrid.innerHTML = '<div class="card-meta">No vendor charges recorded</div>';
        } else {
          vendorGrid.innerHTML = vendors.map((v) =>
            '<div class="vendor-cell">' +
              '<span class="vendor-cell-name">' + escapeHtml(v.vendor) + '</span>' +
              '<span class="vendor-cell-amt">' + escapeHtml(formatMoney(v.spentCents, v.currency)) + '</span>' +
            '</div>'
          ).join('');
        }
      }

      function renderRenewals(renewals) {
        const list = el('renewals-list');
        if (!renewals || renewals.length === 0) {
          list.innerHTML = '<div class="empty-state">No trials or renewals due in the next 14 days</div>';
          return;
        }
        list.innerHTML = renewals.map((r) => {
          const isUrgent = r.eventType === 'trial_end' && r.daysUntil <= 3;
          const dotClass = isUrgent ? 'dot-caution' : 'dot-pending';
          const badge = r.eventType === 'trial_end' ? 'Trial ends' : 'Renews';
          const dayLabel = r.daysUntil <= 0 ? 'Today' : ('In ' + r.daysUntil + 'd');
          const cancelLink = safeLink(r.cancelUrl)
            ? '<a class="link-quiet" href="' + escapeHtml(safeLink(r.cancelUrl)) + '" target="_blank" rel="noopener noreferrer">Cancel link</a>'
            : '';
          return '<div class="renewal-row">' +
            '<div class="renewal-main">' +
              '<div class="renewal-top">' +
                '<span class="status-dot ' + dotClass + '"></span>' +
                '<span class="renewal-vendor">' + escapeHtml(r.vendor) + '</span>' +
                '<span class="card-meta">' + escapeHtml(r.projectName) + '</span>' +
              '</div>' +
              '<div class="renewal-sub">' +
                '<span>' + badge + ' ' + shortDate(r.eventDate) + ' (' + dayLabel + ')</span>' +
                cancelLink +
              '</div>' +
            '</div>' +
            '<div class="renewal-right">' +
              '<span class="amount-mono">' + escapeHtml(formatMoney(r.amountCents, r.currency)) + '</span>' +
              '<span class="card-meta">' + escapeHtml(formatCycle(r.billingCycle)) + '</span>' +
            '</div>' +
          '</div>';
        }).join('');
      }

      function renderApprovals(pending, history) {

        el('approvals-meta').textContent = pending.length + ' awaiting decision';
        const list = el('pending-approvals-list');
        if (pending.length === 0) {
          list.innerHTML = '<div class="empty-state">No pending spend requests in the queue</div>';
        } else {
          list.innerHTML = pending.map((a) => {
            return '<div class="approval-slip">' +
              '<div>' +
                '<div class="approval-head">' +
                  '<span class="ref-stamp">' + escapeHtml(a.refCode) + '</span>' +
                  '<strong>' + escapeHtml(a.vendor) + '</strong>' +
                  '<span class="card-meta">Project ' + escapeHtml(a.projectName) + '</span>' +
                  (a.requestedBy ? '<span class="card-meta">Requested by ' + escapeHtml(a.requestedBy) + '</span>' : '') +
                '</div>' +
                '<p class="approval-desc">' + escapeHtml(a.description) + '</p>' +
                '<div class="approval-meta">' +
                  '<span>' + escapeHtml(a.decisionReason || 'Awaiting owner review') + '</span>' +
                  (a.aliasAddress ? '<span>Alias ' + escapeHtml(a.aliasAddress) + '</span>' : '') +
                  '<span>Expires ' + escapeHtml(formatExpiryUtc(a.expiresAt)) + '</span>' +
                '</div>' +
              '</div>' +
              '<div class="approval-actions">' +
                '<div class="approval-amount-block">' +
                  '<div class="approval-amount">' + escapeHtml(formatMoney(a.amountCents, a.currency)) + '</div>' +
                  '<div class="approval-cycle">' + escapeHtml(formatCycle(a.billingCycle)) + '</div>' +
                '</div>' +
                '<button type="button" class="btn btn-primary btn-sm" data-approve="' + escapeHtml(a.refCode) + '">Approve</button>' +
                '<button type="button" class="btn btn-danger btn-sm" data-deny="' + escapeHtml(a.refCode) + '">Deny</button>' +
              '</div>' +
            '</div>';
          }).join('');
        }

        const tbody = el('decisions-tbody');
        if (history.length === 0) {
          tbody.innerHTML = '<tr><td colspan="6" class="empty-state">No past decisions recorded</td></tr>';
        } else {
          tbody.innerHTML = history.map((a) => {
            const dot = a.status === 'approved' ? 'dot-active' : a.status === 'denied' ? 'dot-denied' : 'dot-muted';
            const modeLabel = a.decisionMode === 'auto' ? ' (auto)' : '';
            return '<tr>' +
              '<td class="mono-cell">' + escapeHtml(a.refCode) + '</td>' +
              '<td>' + escapeHtml(a.projectName) + '</td>' +
              '<td>' + escapeHtml(a.vendor) + '</td>' +
              '<td><span class="status-inline"><span class="status-dot ' + dot + '"></span>' + escapeHtml(a.status + modeLabel) + '</span></td>' +
              '<td class="text-secondary">' + escapeHtml(a.decisionReason || '—') + '</td>' +
              '<td class="num">' + escapeHtml(formatMoney(a.amountCents, a.currency)) + '</td>' +
            '</tr>';
          }).join('');
        }
      }

      function renderAliases(aliases) {
        const filterSelect = el('alias-project-filter');
        const projects = Array.from(new Set(aliases.map((a) => a.projectName))).sort();
        const prevVal = state.aliasProject;
        filterSelect.innerHTML = '<option value="">All projects</option>' +
          projects.map((p) => '<option value="' + escapeHtml(p) + '"' + (p === prevVal ? ' selected' : '') + '>' + escapeHtml(p) + '</option>').join('');

        const q = state.aliasQuery.trim().toLowerCase();
        const filtered = aliases.filter((a) => {
          if (state.aliasProject && a.projectName !== state.aliasProject) return false;
          if (!q) return true;
          return (
            a.projectName.toLowerCase().includes(q) ||
            a.vendor.toLowerCase().includes(q) ||
            a.address.toLowerCase().includes(q)
          );
        });

        const tbody = el('aliases-tbody');
        if (filtered.length === 0) {
          tbody.innerHTML = '<tr><td colspan="6" class="empty-state">No matching aliases</td></tr>';
          return;
        }

        tbody.innerHTML = filtered.map((a) => {
          const isRevoked = a.status === 'revoked';
          const dot = isRevoked ? 'dot-muted' : 'dot-active';
          const action = isRevoked
            ? '<span class="card-meta">Revoked</span>'
            : '<button type="button" class="btn btn-sm" data-revoke="' + a.id + '">Revoke</button>';
          return '<tr class="' + (isRevoked ? 'row-muted' : '') + '">' +
            '<td>' + escapeHtml(a.projectName) + '</td>' +
            '<td>' + escapeHtml(a.vendor) + '</td>' +
            '<td class="mono-cell">' + escapeHtml(a.address) + '</td>' +
            '<td class="mono-cell">' + escapeHtml(a.mode) + '</td>' +
            '<td><span class="status-inline"><span class="status-dot ' + dot + '"></span>' + escapeHtml(a.status) + '</span></td>' +
            '<td class="num">' + action + '</td>' +
          '</tr>';
        }).join('');
      }

      function renderReceiptsAndOtps(receipts, otps) {
        el('receipts-meta').textContent = receipts.length + ' shown (up to 100 most recent)';
        const tbody = el('receipts-tbody');
        if (receipts.length === 0) {
          tbody.innerHTML = '<tr><td colspan="7" class="empty-state">No receipts recorded for this period</td></tr>';
        } else {
          tbody.innerHTML = receipts.map((r) =>
            '<tr>' +
              '<td class="mono-cell">' + shortDate(r.chargedAt) + '</td>' +
              '<td>' + escapeHtml(r.projectName) + '</td>' +
              '<td>' + escapeHtml(r.vendor) + '</td>' +
              '<td class="text-secondary">' + escapeHtml(formatCycle(r.billingCycle)) + '</td>' +
              '<td class="mono-cell">' + escapeHtml(r.invoiceNumber || '—') + '</td>' +
              '<td class="text-secondary">' + escapeHtml(r.description || '—') + '</td>' +
              '<td class="num">' + escapeHtml(formatMoney(r.amountCents, r.currency)) + '</td>' +
            '</tr>'
          ).join('');
        }

        const grid = el('otps-grid');
        if (!otps || otps.length === 0) {
          grid.innerHTML = '<div class="empty-state grid-span-all">No verification codes extracted yet</div>';
        } else {
          grid.innerHTML = otps.map((o) =>
            '<div class="otp-card">' +
              '<div>' +
                '<div class="fw-medium">' + escapeHtml(o.vendor) + (o.projectName ? ' · ' + escapeHtml(o.projectName) : '') + '</div>' +
                '<div class="otp-code">' + escapeHtml(o.code) + '</div>' +
                '<div class="card-meta">' + shortDate(o.receivedAt) + ' ' + escapeHtml(o.receivedAt.slice(11, 16)) + ' UTC</div>' +
                '<div class="card-meta">' + (o.expiresAt ? (Date.parse(o.expiresAt) <= Date.now() ? 'Likely expired' : 'Estimated expiry: ' + escapeHtml(formatExpiryUtc(o.expiresAt))) : 'Expiry unknown') + '</div>' +
              '</div>' +
              '<button type="button" class="btn btn-sm" data-copy-otp="' + escapeHtml(o.code) + '">Copy</button>' +
            '</div>'
          ).join('');
        }
      }

      function renderPolicies(policies) {
        const tbody = el('policies-tbody');
        if (!policies || policies.length === 0) {
          tbody.innerHTML = '<tr><td colspan="5" class="empty-state">No policies configured</td></tr>';
          return;
        }
        tbody.innerHTML = policies.map((p) =>
          '<tr>' +
            '<td class="fw-medium">' + escapeHtml(p.projectName || 'Global default') + '</td>' +
            '<td class="num">' + escapeHtml(p.monthlyCapCents != null ? formatMoney(p.monthlyCapCents, p.currency) : 'None') + '</td>' +
            '<td class="num">' + escapeHtml(formatMoney(p.autoApproveUnderCents, p.currency)) + '</td>' +
            '<td class="text-secondary">' + (p.requireApprovalForTrials ? 'Require approval' : 'Follow threshold') + '</td>' +
            '<td class="num">' + escapeHtml(p.approvalTtlMinutes + 'm') + '</td>' +
          '</tr>'
        ).join('');
      }

      function stepMonth(monthKey, delta) {
        const parts = String(monthKey || '').split('-');
        const y = Number(parts[0]) || new Date().getUTCFullYear();
        const m = Number(parts[1]) || (new Date().getUTCMonth() + 1);
        const d = new Date(Date.UTC(y, m - 1 + delta, 1));
        return d.getUTCFullYear() + '-' + String(d.getUTCMonth() + 1).padStart(2, '0');
      }

      function renderAll(data) {
        state.data = data;
        state.month = data.summary.month;
        el('month-display').textContent = data.summary.month;
        el('page-title').textContent = data.monthLabel;
        el('meta-alias-mode').textContent = data.config.aliasMode === 'domain' && data.config.customDomain
          ? data.config.customDomain
          : data.config.aliasMode;

        const activeAliases = data.aliases.filter((a) => a.status === 'active');
        const projectCount = new Set(activeAliases.map((a) => a.projectName)).size;

        el('nav-pending-count').textContent = String(data.pendingApprovals.length);
        el('nav-alias-count').textContent = String(activeAliases.length);
        el('nav-receipt-count').textContent = String(data.receipts.length);

        el('stat-spend').textContent = data.summary.byCurrency.map(t => formatMoney(t.totalSpentCents, t.currency)).join(' · ');
        el('stat-spend-delta').textContent = data.monthDeltaLabel;
        el('stat-pending').textContent = String(data.pendingApprovals.length);
        el('stat-pending-amount').textContent = data.summary.byCurrency.map(t => formatMoney(t.pendingAmountCents, t.currency)).join(' · ') + ' awaiting review';
        el('stat-renewals').textContent = String(data.upcomingRenewals.length);
        el('stat-aliases').textContent = String(activeAliases.length);
        el('stat-aliases-meta').textContent = 'Across ' + projectCount + (projectCount === 1 ? ' project' : ' projects');

        const currencies = data.summary.byCurrency;
        if (!currencies.some(t => t.currency === state.currency)) state.currency = currencies[0].currency;
        el('reporting-currency').innerHTML = currencies.map(t => '<option value="' + escapeHtml(t.currency) + '"' + (t.currency === state.currency ? ' selected' : '') + '>' + escapeHtml(t.currency) + '</option>').join('');
        const selected = currencies.find(t => t.currency === state.currency);
        el('chart-cap-meta').textContent = (selected.totalMonthlyCapCents != null ? 'Project caps ' + formatMoney(selected.totalMonthlyCapCents, selected.currency) : 'No monthly cap set') + ' · Reserved ' + formatMoney(selected.reservedCents, selected.currency);

        renderChart(data.summary);
        renderRenewals(data.upcomingRenewals);
        renderApprovals(data.pendingApprovals, data.recentDecisions);
        renderAliases(data.aliases);
        renderReceiptsAndOtps(data.receipts, data.recentOtps);
        renderPolicies(data.policies);
      }

      async function loadDashboard(month) {
        const query = month ? ('?month=' + encodeURIComponent(month)) : '';
        const res = await request('/api/dashboard' + query);
        const data = await res.json();
        renderAll(data);
      }

      el('reporting-currency').addEventListener('change', (event) => { state.currency = event.target.value; if (state.data) renderAll(state.data); });

      // Navigation
      document.querySelectorAll('[data-view]').forEach((node) => {
        node.addEventListener('click', (e) => {
          e.preventDefault();
          setView(node.dataset.view);
        });
      });

      el('month-prev-btn').addEventListener('click', () => {
        loadDashboard(stepMonth(state.month, -1));
      });

      el('month-next-btn').addEventListener('click', () => {
        loadDashboard(stepMonth(state.month, 1));
      });

      el('refresh-btn').addEventListener('click', () => {
        loadDashboard(state.month).then(() => showToast('Ledger refreshed'));
      });

      el('export-btn').addEventListener('click', async () => {
        const res = await request('/api/export', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ month: state.month }),
        });
        const payload = await res.json();
        showToast('Exported ' + payload.receiptCount + ' receipts to ' + payload.outDir);
      });

      el('alias-search').addEventListener('input', (e) => {
        state.aliasQuery = e.target.value;
        if (state.data) renderAliases(state.data.aliases);
      });

      el('alias-project-filter').addEventListener('change', (e) => {
        state.aliasProject = e.target.value;
        if (state.data) renderAliases(state.data.aliases);
      });

      el('toggle-alias-form-btn').addEventListener('click', () => {
        el('create-alias-form').classList.toggle('open');
      });

      el('create-alias-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const project = el('new-alias-project').value.trim();
        const vendor = el('new-alias-vendor').value.trim();
        const purpose = el('new-alias-purpose').value.trim();
        const mode = el('new-alias-mode').value || undefined;
        const res = await request('/api/aliases', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ project, vendor, purpose: purpose || undefined, mode }),
        });
        const payload = await res.json();
        el('create-alias-form').reset();
        el('create-alias-form').classList.remove('open');
        showToast((payload.reused ? 'Reused ' : 'Issued ') + payload.alias.address);
        await loadDashboard(state.month);
      });

      document.body.addEventListener('click', async (e) => {
        const approveBtn = e.target.closest('[data-approve]');
        if (approveBtn) {
          if (approveBtn.disabled) return;
          const approveRef = approveBtn.dataset.approve;
          const slipButtons = Array.from(approveBtn.closest('.approval-slip')?.querySelectorAll('button') ?? [approveBtn]);
          slipButtons.forEach((btn) => { btn.disabled = true; });
          try {
            await request('/api/approvals/' + encodeURIComponent(approveRef) + '/approve', {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ reason: 'Approved in local dashboard' }),
            });
            showToast('Approved ' + approveRef);
            await loadDashboard(state.month);
          } finally {
            slipButtons.forEach((btn) => { btn.disabled = false; });
          }
          return;
        }

        const denyBtn = e.target.closest('[data-deny]');
        if (denyBtn) {
          if (denyBtn.disabled) return;
          const denyRef = denyBtn.dataset.deny;
          const slipButtons = Array.from(denyBtn.closest('.approval-slip')?.querySelectorAll('button') ?? [denyBtn]);
          slipButtons.forEach((btn) => { btn.disabled = true; });
          try {
            await request('/api/approvals/' + encodeURIComponent(denyRef) + '/deny', {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ reason: 'Denied in local dashboard' }),
            });
            showToast('Denied ' + denyRef);
            await loadDashboard(state.month);
          } finally {
            slipButtons.forEach((btn) => { btn.disabled = false; });
          }
          return;
        }

        const revokeBtn = e.target.closest('[data-revoke]');
        if (revokeBtn) {
          if (revokeBtn.disabled) return;
          const revokeId = revokeBtn.dataset.revoke;
          revokeBtn.disabled = true;
          try {
            await request('/api/aliases/' + encodeURIComponent(revokeId) + '/revoke', {
              method: 'POST',
            });
            showToast('Revoked alias #' + revokeId);
            await loadDashboard(state.month);
          } finally {
            revokeBtn.disabled = false;
          }
          return;
        }

        const otpCode = e.target.closest('[data-copy-otp]')?.dataset.copyOtp;
        if (otpCode) {
          try {
            await navigator.clipboard.writeText(otpCode);
            showToast('Copied code ' + otpCode);
          } catch {
            showToast('Code: ' + otpCode);
          }
        }
      });

      // Keyboard shortcuts: / focuses alias search, E exports bundle
      document.addEventListener('keydown', (e) => {
        if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.tagName === 'SELECT') return;
        if (e.ctrlKey || e.metaKey || e.altKey) return;
        if (e.key === '/') {
          e.preventDefault();
          setView('aliases');
          el('alias-search').focus();
        } else if (e.key === 'e' || e.key === 'E') {
          e.preventDefault();
          el('export-btn').click();
        }
      });

      loadDashboard().catch((err) => showToast(err.message));
    })();
  </script>
</body>
</html>`;
}
