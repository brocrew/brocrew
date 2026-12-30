import type { PauseNow } from '../../src/main/runtime/host-dependencies'
import { EverythingPaused } from '../../src/main/runtime/host-split/everything-paused'

type Host = ConstructorParameters<typeof EverythingPaused>[1]

/** The person's pause over a host with no conversations, kept in memory; `over` replaces parts of the host. */
export function aPauseOverAStandIn(over: Partial<Host> = {}): EverythingPaused {
  let now: PauseNow = { paused: false }
  return new EverythingPaused(
    () => ({
      read: () => now,
      write: (next) => {
        now = next
      },
    }),
    {
      slots: () => new Map(),
      aPersonStoppedEveryTurn: () => {},
      now: () => Date.now(),
      leftOnTheirServers: () => [],
      stopOnceItsServerIsBack: () => {},
      closesOnceItsServerIsBack: () => false,
      heldAtAStop: () => [],
      interrupt: async () => {},
      close: async () => {},
      noteClosed: () => {},
      release: () => {},
      saysWhatItsWordsWaitFor: () => {},
      saysItWhereARecordIsRead: () => {},
      compactBeforeTheNextInput: () => {},
      endProviderReads: () => {},
      ...over,
    },
  )
}
