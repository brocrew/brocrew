/**
 * 731 · the rail's badge is the number the main process counts, the same one the Dock shows: the
 * window reads it once and takes every push. This stands in for main: `first` is what the read
 * answers, and `push` is main telling the window a new count.
 */
export function standInForMainsCount(first: number | null = null) {
  const listeners = new Set<(count: number) => void>()
  let reads = 0
  window.api = {
    ...window.api,
    waitingCount: {
      read: async () => {
        reads += 1
        return first
      },
      onWaitingCount: (listener: (count: number) => void) => {
        listeners.add(listener)
        return () => listeners.delete(listener)
      },
    },
  }
  return {
    push: (count: number) => {
      for (const listener of listeners) listener(count)
    },
    reads: () => reads,
    listening: () => listeners.size,
  }
}
