import type { LedgerAppends } from '../../src/main/database/ledger-appends'
import type { RuntimeHost } from '../../src/main/runtime/runtime-host'

const later = () => new Promise<void>((resolve) => setImmediate(resolve))

/**
 * Card 327: the host's ledger-append command, made to start each append a turn later, as it will
 * once the writer runs on its own worker. A caller that does not await the command then answers
 * before its rows are down, so a test that reads the ledger when a door answers catches it.
 */
export function appendsATurnLater(host: RuntimeHost): RuntimeHost {
  const at = host as unknown as { ledgerAppends: LedgerAppends }
  const appends = at.ledgerAppends
  at.ledgerAppends = {
    appendTheseRows: async (...said) => (await later(), appends.appendTheseRows(...said)),
  }
  return host
}
