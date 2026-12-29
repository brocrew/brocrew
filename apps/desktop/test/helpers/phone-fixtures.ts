import { resolve } from 'node:path'
import { servePhone, type PhoneAccess } from '../../src/main/phone/phone-access'
import { executeRuntimeCommand } from '../../src/main/runtime/ipc'
import type { RuntimeHost } from '../../src/main/runtime/runtime-host'
import type { ListingAnswer } from '../../src/shared/listing-published'
import { PERSONS_PARTS, type PersonsQueue } from '../../src/shared/persons-published'
import type { RuntimeEventMessage } from '../../src/shared/runtime-ipc'
import { nothingElseWaits, SESSION, type handover } from './queue-fixtures'

/** One idle conversation as the listing carries it. */
export function listed(opened: ReturnType<typeof handover>, cwd: string) {
  return {
    sessionId: SESSION,
    provider: 'claude',
    ref: opened.ref!,
    cwd,
    status: 'idle',
    running: 'in-a-window',
    state: { is: 'idle' },
    named: null,
    approvalMode: 'ask',
    profileId: 'worker',
    reasoningEffort: null,
    model: null,
    planMode: null,
    adoptedAt: null,
    hasTranscript: true,
    child: null,
    lastEnding: null,
    updatedAt: 1,
    resumeRefusal: null,
  } as const
}

/** A stand-in host with one idle conversation listed and nothing waiting on the person. */
export function oneConversationHost(opened: ReturnType<typeof handover>, run: string) {
  const epoch = { run, n: 0 }
  const walk = {
    rows: [],
    walk: 'every-conversation-that-routed' as const,
    ledgers: 1,
    rowsUnread: 0,
  }
  return {
    closing: false,
    providerCatalogue: () => [],
    currentEpoch: () => epoch,
    attachOpenSessions: () => [],
    look: () => opened,
    personsQueue: (): PersonsQueue => ({
      questions: walk,
      decisions: walk,
      ...nothingElseWaits(),
      pendingCards: [],
      published: {
        epoch,
        seq: 1,
        covers: Object.fromEntries(
          PERSONS_PARTS.map((part) => [part, { population: 'persons', complete: true }]),
        ) as PersonsQueue['published']['covers'],
      },
    }),
    listConversations: (): ListingAnswer => ({
      resumable: [listed(opened, opened.cwd)],
      unresumable: [],
      published: { epoch, seq: 1, covers: { population: 'listing', complete: true } },
    }),
  }
}

/** The built phone page on loopback, its commands answered by a stand-in host. */
export async function servePhoneOver(
  host: object,
  options: Partial<
    Pick<
      Parameters<typeof servePhone>[0],
      'handFile' | 'sentPicture' | 'givenFile' | 'beat' | 'themes' | 'localZone' | 'port' | 'host'
    >
  > = {},
): Promise<PhoneAccess> {
  // Commands, and so events, only come once a phone has paired, after `access` is set.
  const sink = {
    ownerId: 'webContents:fictional',
    aPersonIsBehindIt: true,
    alive: true,
    send: (message: RuntimeEventMessage) => access.publish({ kind: 'event', message }),
    sendLiveness() {},
  }
  const access = await servePhone({
    host: '127.0.0.1',
    assets: resolve(import.meta.dirname, '../../out/phone'),
    command: (input) => executeRuntimeCommand(host as unknown as RuntimeHost, sink, input),
    localZone: () => null,
    ...options,
    themes: options.themes ?? {
      refresh: async () => ({ active: 'defined', requested: null, themes: [] }),
      reading: () => ({ active: 'defined', theme: null, version: null, assetVersions: {} }),
      asset: () => null,
    },
  })
  return access
}
