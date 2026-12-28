import { EverythingPaused } from '../../src/main/runtime/host-split/everything-paused'

type Host = ConstructorParameters<typeof EverythingPaused>[1]

/** The person's pause over a host with no conversations, kept in memory; `over` replaces parts of the host. */
export function aPauseOverAStandIn(over: Partial<Host> = {}): EverythingPaused {
  let on = false
  return new EverythingPaused(
    () => ({
      read: () => on,
      write: (paused) => {
        on = paused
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
      compactBeforeTheNextInput: () => {},
      endProviderReads: () => {},
      ...over,
    },
  )
}
