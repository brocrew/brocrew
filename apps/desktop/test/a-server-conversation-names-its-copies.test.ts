import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, expect, it } from 'vitest'
import type { StartOptions } from '@brobot2/runtime'
import { FakeRuntime } from '@brobot2/runtime/testing'
import type { AgentDoor } from '../src/main/agent-launch'
import { type AppDatabase, openDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'
import type { HandedOnTheServer } from '../src/main/remote-server/files'
import { classifyHandedPath } from '../src/main/runtime/handed-path'
import { sinkOwnerId } from '../src/main/runtime/window-caller'
import type { HandedPath } from '../src/shared/attachment-contracts'
import type { TranscriptEvent } from '../src/shared/conversation-events'
import { aDoor } from './helpers/a-door'
import { RuntimeHost } from './helpers/test-host'
import { anAgentElsewhere } from './lib/an-agent-elsewhere'
import { neutralHostDeps, RecordingSink } from './lib/host-fixture'

const migrationsFolder = join(dirname(fileURLToPath(import.meta.url)), '../src/main/db/migrations')

/**
 * A conversation whose program runs on a server hands it the server's copies of the files attached
 * to a turn, never the paths of this Mac, while what the person sees is still their own files. A
 * file that could not be copied stops the delivery.
 */

const FOLDER = '/srv/work'
const HOME = '/srv/home'
const COPIES = '/home/ubuntu/.brocrew/c/c1/files/abc123'

const notHere = (what: string) => (): never => {
  throw new Error(`the host asked this machine for ${what}`)
}

class AWindow extends RecordingSink {
  override readonly ownerId = sinkOwnerId({ id: 1 })
}

/** A runtime that remembers the exact words handed to the provider. */
class RecordingRuntime extends FakeRuntime {
  readonly sent: string[] = []
  override async start(options: StartOptions) {
    const handle = await super.start(options)
    const sent = this.sent
    return new Proxy(handle, {
      get(target, key, receiver) {
        if (key !== 'send') return Reflect.get(target, key, receiver)
        return async (text: string) => {
          sent.push(text)
          return await target.send(text)
        }
      },
    })
  }
}

let dir: string
let db: AppDatabase
let store: SessionStore
let runtime: RecordingRuntime
let host: RuntimeHost
let file: HandedPath
let copyFails: string | null
let copyNames: boolean
let copied: string[][]
let folderCopies: number

/** The copier a server conversation carries: names `COPIES/<name>` for what it copied. */
const onTheServer: HandedOnTheServer = {
  copy: async (handed) => {
    copied.push(handed.map((one) => one.path))
    if (copyFails !== null) throw new Error(copyFails)
    if (!copyNames) return []
    return handed.map((one) => {
      if (one.kind === 'file') return { path: `${COPIES}/${basename(one.path)}` }
      const number = ++folderCopies
      return { path: `${COPIES}/copy-${number}/project`, warning: `Skipped entry ${number}.` }
    })
  },
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'brobot2-server-copies-'))
  db = openDatabase(join(dir, 'app.db'))
  applyMigrations(db, migrationsFolder)
  store = createSessionStore(db)
  runtime = new RecordingRuntime('codex')
  copyFails = null
  copyNames = true
  copied = []
  folderCopies = 0
  const base = aDoor(() => dir)
  const door: AgentDoor = {
    ...base,
    launchAgent: async (agent) => ({
      ...anAgentElsewhere(agent, runtime, HOME),
      handedOnTheServer: onTheServer,
    }),
    workingFolder: () => FOLDER,
  }
  host = new RuntimeHost({
    ...neutralHostDeps(() => dir),
    door,
    store,
    providerHomePath: () => HOME,
    newSessionId: () => 'sess_one',
    resolveCwd: notHere('the working folder'),
    readInstructions: notHere('the instructions'),
    readProviderConfig: notHere('the configuration'),
  })
  writeFileSync(join(dir, 'notes.md'), '# notes\n')
  const chosen = await classifyHandedPath(join(dir, 'notes.md'), FOLDER)
  if (!('handed' in chosen)) throw new Error('fixture path did not classify')
  file = chosen.handed
})

afterEach(async () => {
  await host.closeAll()
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

const open = async (): Promise<string> =>
  (await host.createSession({ provider: 'codex' }, new AWindow())).sessionId

const turns = (sessionId: string) =>
  store
    .events(sessionId)
    .map((entry) => entry.event)
    .filter(
      (event): event is Extract<TranscriptEvent, { type: 'user_turn' }> =>
        event.type === 'user_turn',
    )

it('hands the provider the server copy and keeps the person’s own file in what they see', async () => {
  const sessionId = await open()
  await host.send(sessionId, 'read this for me', new AWindow(), [file])

  expect(runtime.sent).toHaveLength(1)
  expect(runtime.sent[0]).toContain(JSON.stringify(`${COPIES}/notes.md`))
  expect(runtime.sent[0]).not.toContain(file.path)
  expect(runtime.sent[0]).not.toContain(dir)
  const [turn] = turns(sessionId)
  expect(turn?.attachments).toEqual([file])
})

it('stops the send, and sends nothing, when a file could not be copied', async () => {
  const sessionId = await open()
  copyFails = 'Could not copy notes.md to the server: Connection closed'
  await expect(host.send(sessionId, 'read this', new AWindow(), [file])).rejects.toThrow(
    'Could not copy notes.md to the server: Connection closed',
  )
  expect(runtime.sent).toEqual([])
  expect(turns(sessionId)).toEqual([])
})

it('never lets a path of this Mac through for a file that was not copied', async () => {
  const sessionId = await open()
  copyNames = false
  await expect(host.send(sessionId, 'read this', new AWindow(), [file])).rejects.toThrow(
    /was not copied to the server/,
  )
  expect(runtime.sent).toEqual([])
})

it('copies nothing for a turn with nothing attached', async () => {
  const sessionId = await open()
  await host.send(sessionId, 'just words', new AWindow())
  expect(copied.flat()).toEqual([])
  expect(runtime.sent).toHaveLength(1)
})

const letTheBusyTurnEnd = async (sessionId: string) => {
  await host.respondPermission(sessionId, 'turn_1_perm', { outcome: 'allow' }, new AWindow())
  for (let i = 0; i < 100; i++) {
    const unqueued = store
      .events(sessionId)
      .some((entry) => entry.event.type === 'message_unqueued')
    if (unqueued || turns(sessionId).length > 1) return
    await new Promise((done) => setTimeout(done, 20))
  }
}

it('copies a file queued behind a busy turn when the message goes', async () => {
  const sessionId = await open()
  await host.send(sessionId, 'keep busy', new AWindow())
  const outcome = await host.queueMessage(sessionId, 'and then this', new AWindow(), [file])
  expect(outcome.outcome).toBe('queued')
  await letTheBusyTurnEnd(sessionId)

  expect(runtime.sent.at(-1)).toContain(JSON.stringify(`${COPIES}/notes.md`))
  expect(runtime.sent.at(-1)).not.toContain(file.path)
  expect(turns(sessionId).at(-1)?.attachments).toEqual([file])
})

it('frames each held message with its own copy of a shared attachment', async () => {
  const sessionId = await open()
  const path = join(dir, 'project')
  mkdirSync(path)
  const attachment = await classifyHandedPath(path, FOLDER)
  if (!('handed' in attachment)) throw new Error(attachment.refusal)
  await host.send(sessionId, 'keep busy', new AWindow())
  await host.queueMessage(sessionId, 'first folder', new AWindow(), [attachment.handed])
  await host.queueMessage(sessionId, 'second folder', new AWindow(), [attachment.handed])
  await letTheBusyTurnEnd(sessionId)

  const handed = runtime.sent.slice(1).join('\n')
  const first = handed.indexOf('first folder')
  const second = handed.indexOf('second folder')
  expect(first).toBeGreaterThanOrEqual(0)
  expect(second).toBeGreaterThan(first)
  const firstCopy = handed.slice(first, second)
  const secondCopy = handed.slice(second)
  const copyNumber = firstCopy.includes(`${COPIES}/copy-1/project`) ? 1 : 2
  expect(firstCopy).toContain(`${COPIES}/copy-${copyNumber}/project`)
  expect(firstCopy).toContain(`Skipped entry ${copyNumber}.`)
  expect(secondCopy).toContain(`${COPIES}/copy-${3 - copyNumber}/project`)
  expect(secondCopy).toContain(`Skipped entry ${3 - copyNumber}.`)
  expect(handed).not.toContain(path)
})

it('ends a queued message unsent, with the reason, when its file cannot be copied', async () => {
  const sessionId = await open()
  await host.send(sessionId, 'keep busy', new AWindow())
  await host.queueMessage(sessionId, 'and then this', new AWindow(), [file])
  copyFails = 'Could not copy notes.md to the server: Connection closed'
  await letTheBusyTurnEnd(sessionId)

  const ended = store
    .events(sessionId)
    .map((entry) => entry.event)
    .filter((event) => event.type === 'message_unqueued')
    .at(-1)
  expect(ended).toMatchObject({
    reason: 'abandoned',
    detail: 'Could not copy notes.md to the server: Connection closed',
    text: 'and then this',
  })
  expect(runtime.sent).toHaveLength(1)
  expect(turns(sessionId).map((turn) => turn.text)).toEqual(['keep busy'])
})
