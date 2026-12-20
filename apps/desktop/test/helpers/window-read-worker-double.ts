import { EventEmitter } from 'node:events'
import { vi } from 'vitest'
import type { WindowReadWorker } from '../../src/main/db/window-worker-reader'

/** A window reader's worker that records what it is sent and answers nothing until told to. */
export class ReadWorker extends EventEmitter implements WindowReadWorker {
  readonly sent: unknown[] = []
  postMessage(message: unknown): void {
    this.sent.push(message)
  }
  terminate = vi.fn(async () => 0)
}

/** The answer to a routes read with nothing in it. */
export const routesResult = {
  kind: 'routes' as const,
  routes: [],
  questions: {
    walk: 'every-conversation-that-routed' as const,
    rows: [],
    ledgers: 0,
    rowsUnread: 0,
  },
  decisions: {
    walk: 'every-conversation-that-routed' as const,
    rows: [],
    ledgers: 0,
    rowsUnread: 0,
  },
}
