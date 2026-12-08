import {
  giveToConversation,
  readGivenTask,
  giveWorkerAndClaimItsBrief,
  ownedFixturePiece,
} from './give-fixture'
import { waitFor } from './f093-host'
import type { TranscriptEvent } from '../../src/shared/conversation-events'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach } from 'vitest'
import { FakeProviderSessions } from '@brobot2/runtime/testing'
import type { FakeSessionHandle } from '@brobot2/runtime/testing'
import type { Provider } from '@brobot2/shared'
import { type AppDatabase, openDatabase } from '../../src/main/db/connection'
import { applyMigrations } from '../../src/main/db/migrate'
import { createSessionStore, type SessionStore } from '../../src/main/db/session-store'
import { RuntimeHost } from '../helpers/giver-notice-host'
import { agentToolsFor, type ToolName } from '../../src/main/runtime/agent-tools'
import { resourcesRoot } from '../../src/main/resources/resources'
import { resolveSessionCwd } from '../../src/main/runtime/scratch-cwd'
import { theMessagesOf } from '../../src/shared/runtime-ipc'
import { ProviderDouble, anOpenGate, type ResumeGate } from './provider-double'
import {
  fixtureProviderConfig,
  RecordingSink,
  syntheticProviderHome,
  neutralHostDeps,
} from './host-fixture'
import { peopleOpener } from '../helpers/person-opens-session'
import { closeAndRemove } from '../helpers/scratch-host'

/** The rig the tests of a giver and its piece's owner share: a real host and ledger on the Fake. */
const here = dirname(fileURLToPath(import.meta.url))
const migrationsFolder = join(here, '../../src/main/db/migrations')

export interface GiverRig {
  userData: string
  root: string
  db: AppDatabase
  store: SessionStore
  host: RuntimeHost
  handles: FakeSessionHandle[]
  window: RecordingSink
}

/** Registers the hooks inside the caller's `describe`; `made` takes each test's fresh rig. */
export function useGiverRig(
  {
    prefix,
    startsAt,
    firstBrief,
    counted,
  }: {
    prefix: string
    startsAt: number
    firstBrief: string
    /** Hears how many conversations this test's host has started. */
    counted?: (sessions: number) => void
  },
  made: (rig: GiverRig) => void,
) {
  let userData: string
  let root: string
  let db: AppDatabase
  let store: SessionStore
  let host: RuntimeHost
  let handles: FakeSessionHandle[]
  let issued: FakeProviderSessions
  let counter: number
  let clock: number
  let window: RecordingSink
  let gate: ResumeGate
  const tick = (): number => clock++

  beforeEach(() => {
    userData = mkdtempSync(join(tmpdir(), `${prefix}`))
    root = mkdtempSync(join(tmpdir(), `${prefix}root-`))
    db = openDatabase(join(userData, 'brobot2.sqlite'))
    applyMigrations(db, migrationsFolder)
    clock = startsAt
    store = createSessionStore(db, tick)
    counter = 0
    counted?.(counter)
    handles = []
    issued = new FakeProviderSessions()
    gate = anOpenGate()
    window = new RecordingSink('webContents:1')
    host = new RuntimeHost({
      store,
      ...neutralHostDeps(() => userData),
      createRuntime: (provider: Provider) => new ProviderDouble(provider, handles, issued, gate),
      prepareProviderHome: syntheticProviderHome(() => userData),
      providerHomePath: (provider: Provider) => join(userData, 'provider-homes', provider),
      resolveCwd: (sessionId, requested) => resolveSessionCwd(userData, sessionId, requested),
      resourcesRoot: () => resourcesRoot(userData),
      newSessionId: () => {
        counter += 1
        counted?.(counter)
        return `sess_${counter}`
      },
      now: tick,
      readProviderConfig: fixtureProviderConfig,
    })
    made({ userData, root, db, store, host, handles, window })
  })

  afterEach(async () => {
    await closeAndRemove([host], db, userData, root)
  })

  const events = (sessionId: string): TranscriptEvent[] =>
    store.events(sessionId).map((entry) => entry.event)

  /** A real macrotask pause, so a negative is measured after whatever was queued has run. */
  const letItSettle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 50))

  /** An identity a give can name: opened by a person, then closed. */
  const { personOpens, bringIdentityIntoBeing } = peopleOpener(() => ({ host, root, window }))

  const callFull = async (
    caller: string,
    name: ToolName,
    args: Record<string, unknown> = {},
  ): Promise<{ structured: Record<string, unknown>; text: string }> => {
    const tool = agentToolsFor(host, caller).tools.find((one) => one.name === name)
    if (tool === undefined) throw new Error(`no such tool: ${name}`)
    const result = await tool.call(args)
    return { structured: result.structured as Record<string, unknown>, text: result.text }
  }

  const callOn = async (
    caller: string,
    name: ToolName,
    args: Record<string, unknown> = {},
  ): Promise<Record<string, unknown>> => (await callFull(caller, name, args)).structured

  const cardsOn = (id: string): number =>
    events(id).filter((event) => event.type === 'permission_request').length

  const isIdle = (id: string): boolean => {
    const last = events(id)
      .filter((event) => event.type === 'status')
      .at(-1) as { state?: string } | undefined
    return last?.state === 'idle'
  }

  /** The person answers the last card of a parked turn, and the turn ends. */
  const letTheTurnEnd = async (id: string): Promise<void> => {
    const card = events(id)
      .filter((event) => event.type === 'permission_request')
      .at(-1) as { id: string } | undefined
    if (card === undefined) throw new Error(`${id} is not parked`)
    await host.respondPermission(id, card.id, { outcome: 'allow' }, window)
    await letItSettle()
  }

  /** What the PROVIDER was handed: the Fake echoes each send as an assistant message. */
  const saidToProvider = (id: string): string[] =>
    events(id)
      .filter((event) => event.type === 'assistant_message')
      .map((event) => (event as { text: string }).text)
      .filter((text) => text.startsWith('echo: '))
      .map((text) => text.slice('echo: '.length))

  /**
   * What a conversation READ: every message it was handed, oldest first.
   *
   * 🔴 **D-027 moved where a message sits on the ledger**: what was held goes out as ONE turn, and a
   * turn of two or more carries each message as a `part` — its top level is the words joined and
   * names no notice, no piece and no sender. ⚑ So this reads every turn through `theMessagesOf`, as
   * the product's own readers do, and one entry here is still one message a conversation read.
   */
  const read = (
    id: string,
  ): { text: string; piece?: string; label?: string; appNotice?: string }[] =>
    events(id).flatMap((event) =>
      event.type === 'user_turn'
        ? theMessagesOf(event).map((message) => ({
            text: message.text,
            ...(message.piece === undefined ? {} : { piece: message.piece }),
            ...(message.label === undefined ? {} : { label: message.label }),
            ...(message.appNotice === undefined ? {} : { appNotice: message.appNotice }),
          }))
        : [],
    )
  const rowsOf = <T extends TranscriptEvent['type']>(
    id: string,
    type: T,
  ): Extract<TranscriptEvent, { type: T }>[] =>
    events(id).filter(
      (event): event is Extract<TranscriptEvent, { type: T }> => event.type === type,
    )

  const pieceOf = (owner: string, piece: string) => ownedFixturePiece(store, owner, piece)

  /** A give, answered `ok`. `under` names the giver's own piece. */
  const aGive = (
    giver: string,
    profile: string,
    title: string,
    brief: string,
    to: string,
    extra: Record<string, unknown> = {},
  ) =>
    readGivenTask(() =>
      callOn(giver, 'give_work', { ...giveToConversation(to, profile, title, brief), ...extra }),
    )

  /** A PM a person opened and a worker parked on the card its first brief raised. */
  const aPmAndItsWorker = (suffix = '', title = 'the first piece') =>
    giveWorkerAndClaimItsBrief({ host, store, window, personOpens }, suffix, title, firstBrief)

  /** The same, with the worker's first turn let end: it holds the piece and is idle. */
  const anIdleWorker = async (suffix = '') => {
    const made = await aPmAndItsWorker(suffix)
    await letTheTurnEnd(made.worker)
    await waitFor(() => isIdle(made.worker), 'the worker to go idle')
    return made
  }

  const wrote = (name: string, content: Buffer | string): string => {
    const path = join(root, name)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, content)
    return path
  }

  return {
    events,
    letItSettle,
    personOpens,
    bringIdentityIntoBeing,
    callFull,
    callOn,
    cardsOn,
    isIdle,
    letTheTurnEnd,
    saidToProvider,
    read,
    rowsOf,
    pieceOf,
    aGive,
    aPmAndItsWorker,
    anIdleWorker,
    wrote,
  }
}
