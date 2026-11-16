/** One admitted module's operation, acknowledgement and immediate application effects. */
export function createDatabaseCompletionOrder() {
  let accepting = true
  let tail: Promise<void> = Promise.resolve()

  return {
    accept<T>(
      operation: () => Promise<T>,
      completed: (outcome: PromiseSettledResult<T>) => undefined,
    ): Promise<T> {
      if (!accepting) return Promise.reject(new Error('the database is closing'))

      const current = tail.then(async () => {
        let outcome: PromiseSettledResult<T>
        try {
          outcome = { status: 'fulfilled', value: await operation() }
        } catch (reason) {
          outcome = { status: 'rejected', reason }
        }

        completed(outcome)
        if (outcome.status === 'rejected') throw outcome.reason
        return outcome.value
      })
      tail = current.then(
        () => undefined,
        () => undefined,
      )
      return current
    },

    /** Joins the already admitted operations, including their rejection effects. */
    drain(): Promise<void> {
      return tail
    },

    /** Called after final saves are admitted; later calls join the same settled-work barrier. */
    seal(): Promise<void> {
      accepting = false
      return tail
    },
  }
}

export type DatabaseCompletionOrder = ReturnType<typeof createDatabaseCompletionOrder>
