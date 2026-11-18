import type { RuntimeHostDeps } from './host-dependencies'

export type RuntimeHostReaders = Pick<
  RuntimeHostDeps,
  | 'memoryKnowledge'
  | 'limitsReader'
  | 'workSearchReader'
  | 'pastWorkSearchReader'
  | 'windowReader'
  | 'filesLibraries'
  | 'teamProfileGraphs'
>

/** Every acquired reader is joined even when one close throws synchronously. */
export async function closeRuntimeHostReaders(readers: RuntimeHostReaders): Promise<void> {
  const results = await Promise.allSettled(
    [
      () => readers.memoryKnowledge?.close(),
      () => readers.limitsReader?.close(),
      () => readers.workSearchReader?.close(),
      () => readers.pastWorkSearchReader?.close(),
      () => readers.windowReader?.close(),
      () => readers.filesLibraries?.close(),
      () => readers.teamProfileGraphs?.close(),
    ].map((close) => Promise.resolve().then(close)),
  )
  const failures = results.flatMap((result) =>
    result.status === 'rejected' ? [result.reason] : [],
  )
  if (failures.length) throw new AggregateError(failures, 'Runtime readers did not finish closing')
}

/** The writer must remain open until the owner that failed to exit is resolved. */
export class HostInitializationCleanupFailed extends AggregateError {
  constructor(initialization: unknown, cleanup: unknown) {
    super(
      [initialization, cleanup],
      'Runtime initialization failed and its resources did not finish closing',
      {
        cause: initialization,
      },
    )
  }
}

export async function closeStartupPlugins(
  controller: { close(): void | Promise<void> },
  supervisor: { quit(): void | Promise<void> },
): Promise<void> {
  const failures: unknown[] = []
  for (const close of [() => controller.close(), () => supervisor.quit()]) {
    try {
      await close()
    } catch (error) {
      failures.push(error)
    }
  }
  if (failures.length === 1) throw failures[0]
  if (failures.length > 1)
    throw new AggregateError(failures, 'Startup plugins did not finish closing')
}
