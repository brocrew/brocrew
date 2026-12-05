import type * as AtomicWrite from '@brobot2/runtime/atomic-write'

/** The atomic-write module with the same tries and no pause between them. */
export function withoutPauses(real: typeof AtomicWrite): typeof AtomicWrite {
  const sleep = () => new Promise<void>((resolve) => setImmediate(resolve))
  return { ...real, retrying: (op, options) => real.retrying(op, { sleep, ...options }) }
}
