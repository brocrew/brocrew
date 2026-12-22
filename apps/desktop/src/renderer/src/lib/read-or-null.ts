/** Answers with what `ask` answered, or with `refused` of the cause when it threw or was refused. */
export async function askOr<T>(ask: () => Promise<T>, refused: (cause: unknown) => T): Promise<T> {
  try {
    return await ask()
  } catch (cause) {
    return refused(cause)
  }
}

/** Answers with what the read answered, or `null` when it threw or was refused. */
export function readOrNull<T>(read: () => Promise<T>): Promise<T | null> {
  return askOr<T | null>(read, () => null)
}
