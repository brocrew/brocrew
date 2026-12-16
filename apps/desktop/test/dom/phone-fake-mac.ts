import { vi } from 'vitest'

const epoch = { run: 'fictional-run', n: 0 }
const walk = { rows: [], walk: 'every-conversation-that-routed', ledgers: 1, rowsUnread: 0 }
const covers = Object.fromEntries(
  [
    'questions',
    'decisions',
    'instructionAsks',
    'mcpServerRequests',
    'stalled',
    'stopped',
    'incidents',
  ].map((part) => [part, { population: 'persons', complete: true }]),
)
const queue = {
  questions: walk,
  decisions: walk,
  instructionAsks: { rows: [], rowsUnread: 0 },
  mcpServerRequests: { rows: [], rowsUnread: 0 },
  stalled: walk,
  stopped: walk,
  waitingOnWhoWrote: walk,
  incidents: walk,
  pendingCards: [],
  published: { epoch, seq: 1, covers },
}
const listing = {
  resumable: [],
  unresumable: [],
  published: { epoch, seq: 1, covers: { population: 'listing', complete: true } },
}

/** A phone linked to a Mac that answers its lists and refuses to read the launch choices. */
export function aPhoneWhoseLaunchChoicesFail(detail: string): { asked: () => number } {
  let asked = 0
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string, init: { body: string }) => {
      const { kind } = JSON.parse(init.body) as { kind: string }
      if (kind === 'personsQueue') return Response.json({ value: queue })
      if (kind === 'listConversations') return Response.json({ value: listing })
      if (kind === 'resolveProviderLaunch') {
        asked += 1
        return Response.json({ error: detail }, { status: 409 })
      }
      return Response.json({}, { status: 500 })
    }),
  )
  class LinkedSocket {
    static readonly OPEN = 1
    static readonly CLOSING = 2
    readyState = 1
    onclose: (() => void) | null = null
    onmessage: ((event: { data: string }) => void) | null = null
    constructor() {
      const link = { kind: 'link', id: 'fictional-link', beat: 4000 }
      queueMicrotask(() => this.onmessage?.({ data: JSON.stringify(link) }))
    }
    close(): void {}
  }
  vi.stubGlobal('WebSocket', LinkedSocket)
  return { asked: () => asked }
}
