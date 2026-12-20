import { performance } from 'node:perf_hooks'

/**
 * A tracer for the phases of a suite's fixture, under one fixture label: each phase logs when it
 * begins and when it ends (fulfilled, rejected, returned or threw) with the time it took, and
 * hands back what the operation returned, the same promise included, or throws what it threw.
 */
export const fixturePhaseTracer =
  (fixture: string) =>
  <T>(phase: string, operation: () => T): T => {
    const began = performance.now()
    const emit = (event: string, outcome?: string): void => {
      console.log(
        JSON.stringify({
          fixture,
          phase,
          event,
          outcome,
          atMs: performance.now(),
          elapsedMs: performance.now() - began,
        }),
      )
    }
    emit('begin')
    try {
      const value = operation()
      if (value instanceof Promise) {
        void value.then(
          () => {
            emit('end', 'fulfilled')
          },
          () => {
            emit('end', 'rejected')
          },
        )
        return value
      }
      emit('end', 'returned')
      return value
    } catch (error) {
      emit('end', 'threw')
      throw error
    }
  }
