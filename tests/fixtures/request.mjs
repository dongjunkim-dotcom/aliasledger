import { openLedgerDatabase, LedgerRepository, evaluateSpendApproval } from '../../dist/index.js';
const conn = openLedgerDatabase(process.argv[2]);
try {
  const result = await evaluateSpendApproval(new LedgerRepository(conn.db), {
    project: 'parallel',
    vendor: 'Vendor',
    description: 'Parallel request',
    amountCents: 3000,
  });
  process.stdout.write(JSON.stringify(result.approval.status));
} finally {
  conn.close();
}
