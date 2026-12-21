import { pollUntil } from '../helpers/test-timing'

export function waitFor(predicate: () => boolean, what: string): Promise<void> {
  return pollUntil(predicate, what, { intervalMs: 5, timeoutMs: 2_000 })
}
