import { spawnSync } from 'node:child_process';

const checks = ['position-reconciliation', 'current-fx', 'history-import', 'current-fund-history', 'input-workbook', 'current-risk', 'daily-member-risk', 'daily-quotes', 'member-history', 'confirmed-risk-repair', 'unit-ledger'];
for (const check of checks) {
  const result = spawnSync(process.execPath, ['--no-warnings', '--import', './scripts/register-types.mjs', `scripts/verify-${check}.mjs`], { stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}
