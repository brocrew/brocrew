import { expect, vi } from 'vitest'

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
/** What the Mac lists for the person when nothing waits. */
export const queue = {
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
export function aPhoneWhoseLaunchChoicesFail(detail: string): FakeMac {
  return aPhoneWhoseLaunchChoicesSay(async () => Response.json({ error: detail }, { status: 409 }))
}

/** A phone linked to a Mac that answers its lists and never finishes reading the launch choices. */
export function aPhoneWhoseLaunchChoicesNeverArrive(): FakeMac {
  return aPhoneWhoseLaunchChoicesSay(() => new Promise<Response>(() => {}))
}

interface FakeMac {
  asked: () => number
  listed: () => boolean
  /** The Mac's link closes and stays closed, as when the phone loses it. */
  drop: () => void
  /** The link closes and the phone gets a new one, as after its screen was locked. */
  relink: () => void
}

/** A phone linked to a Mac that also answers the commands `more` knows, by their body. */
export function aPhoneWhoseMacAlsoAnswers(
  more: (body: { kind: string } & Record<string, unknown>) => Promise<Response> | undefined,
): FakeMac {
  return aPhoneWhoseLaunchChoicesSay(() => new Promise<Response>(() => {}), more)
}

function aPhoneWhoseLaunchChoicesSay(
  choices: () => Promise<Response>,
  more: (body: { kind: string } & Record<string, unknown>) => Promise<Response> | undefined = () =>
    undefined,
): FakeMac {
  let asked = 0
  let dropped = false
  let listed = false
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string, init: { body: string }) => {
      const body = JSON.parse(init.body) as { kind: string } & Record<string, unknown>
      const { kind } = body
      const answered = more(body)
      if (answered !== undefined) return answered
      if (kind === 'personsQueue') return Response.json({ value: queue })
      if (kind === 'currentEpoch') return Response.json({ value: epoch })
      if (kind === 'listConversations') {
        listed = true
        return Response.json({ value: listing })
      }
      if (kind === 'agentIdentities') {
        const value = { identities: [], foldersWithoutARow: [], defaultApprovalMode: 'ask' }
        return Response.json({ value })
      }
      if (kind === 'resolveProviderLaunch') {
        asked += 1
        return choices()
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
    static last: LinkedSocket | null = null
    constructor() {
      LinkedSocket.last = this
      const link = { kind: 'link', id: 'fictional-link', beat: 4000 }
      // A dropped Mac takes no new link, so the phone stays disconnected.
      if (!dropped) queueMicrotask(() => this.onmessage?.({ data: JSON.stringify(link) }))
    }
    close(): void {}
  }
  vi.stubGlobal('WebSocket', LinkedSocket)
  const drop = (): void => {
    dropped = true
    LinkedSocket.last?.onclose?.()
  }
  const relink = (): void => {
    const old = LinkedSocket.last!
    old.readyState = 3
    old.onclose?.()
  }
  return { asked: () => asked, listed: () => listed, drop, relink }
}

/** The phone has its lists, so it counts as connected and a New conversation reads the choices. */
export async function linked(mac: { listed: () => boolean }): Promise<void> {
  await expect.poll(mac.listed).toBe(true)
  await new Promise((done) => setTimeout(done, 0))
}
