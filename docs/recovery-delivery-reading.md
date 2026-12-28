# Recovery delivery reads retained for observation

This branch preserves the failing delivery regression from 5a7334e61ea8078d195b2a069a3b25e9d4e0a0e7. It is evidence for a later change and is not a delivery repair.

Run `pnpm exec vitest run --project desktop apps/desktop/test/reconciliation-preparation-stays-off-main.test.ts -t 'the first pass with' --maxWorkers=1` on an isolated test machine. Missing or busy preparation first defers without a main given-work read. After the next tick delivers its one reminder, the final assertion records four direct main given-work reads:

- `ReconciliationNotices.deliverReconciliation`, while composing the reminder.
- `ReconciliationNotices.reconciliationNoticeStillGoes`, before the paced start.
- `Reconciliation.dropObsoleteReconciliationNotices`, from queue flush during reopen.
- The same freshness check from `QueuedDeliveries.runFlush`, after turn preparation.

All four reach `Reconciliation.reconciliationReading` and `oneWorkOutReadPerAnswer`. No missing-fact delivery fix is implemented. Returning false on unavailable facts could retract a needed notice or record a failed delivery; returning true could send a stale one. A future change must preserve incident/message IDs, distinguish missing evidence from obsolete work, and retry without holding unrelated messages. No small safe cure has yet been verified.

The preparation-only pull request records these remaining calls. Observe a build containing that change before deciding whether a delivery change is needed. Keep this branch until that observation is complete.
