import { callAs } from './helpers/call-tool'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, sep } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { CodexRuntime } from '@brobot2/runtime/codex'
import { deferred } from '../../../packages/runtime/test/fixtures/plugin-readiness'
import { openDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'
import { RuntimeHost } from './helpers/test-host'
import { neutralHostDeps, RecordingSink, syntheticProviderHome } from './lib/host-fixture'
import { ScriptedCodex } from './lib/scripted-codex-compaction'
import { waitFor } from './lib/scripted-codex-host'

/**
 * A give that names a new model for an existing Codex conversation: the turn that carries its brief
 * starts on that model, idle or behind a queued compaction, and a model Codex refuses is told to the
 * giver. The real host and CodexRuntime run over a scripted app-server; what is read is what the
 * adapter put on the wire.
 */

const cleanup: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close()
})

interface App {
  readonly host: RuntimeHost
  readonly store: SessionStore
  readonly servers: ScriptedCodex[]
  /** Holds every ordinary turn's start until resolved, while set. */
  turnsMayStart: Promise<void> | null
  /** Holds a reopen's thread until resolved, while set. */
  threadsMayResume: Promise<void> | null
}

function anApp(): App {
  const folder = mkdtempSync(join(tmpdir(), 'give-switches-model-'))
  const db = openDatabase(join(folder, 'app.sqlite'))
  applyMigrations(db, join(import.meta.dirname, '../src/main/db/migrations'))
  const store = createSessionStore(db)
  const servers: ScriptedCodex[] = []
  let counter = 0
  const app: App = {
    store,
    servers,
    turnsMayStart: null,
    threadsMayResume: null,
    host: new RuntimeHost({
      store,
      ...neutralHostDeps(() => folder),
      createRuntime: () =>
        new CodexRuntime((context) => {
          const server = new ScriptedCodex(context.providerHome, `th_${String(servers.length)}`)
          server.models = ['m', 'm2', 'm-refused']
          server.refusesModel = 'm-refused'
          server.ordinaryTurnMayStart = app.turnsMayStart
          server.threadMayResume = app.threadsMayResume
          servers.push(server)
          return server
        }),
      prepareProviderHome: syntheticProviderHome(() => folder),
      providerHomePath: (provider, profileId) =>
        join(folder, 'provider-homes', profileId, provider),
      resolveCwd: () => folder,
      readProviderConfig: (_provider, home) => ({
        home,
        homeEnv: 'CODEX_HOME',
        model: 'm',
        authNote: null,
        files: [],
      }),
      newSessionId: () => `sess_${String(++counter)}`,
    }),
  }
  cleanup.push(async () => {
    await app.host.closeAll()
    db.close()
    rmSync(folder, { recursive: true, force: true })
  })
  return app
}

const theWorkersServer = (app: App): ScriptedCodex | undefined =>
  app.servers.filter((one) => one.home.includes(`${sep}worker${sep}`)).at(-1)

const theBrief = (server: ScriptedCodex, brief: string) =>
  server.requests.find(
    (one) => one.method === 'turn/start' && JSON.stringify(one.params['input']).includes(brief),
  )?.params

/** A PM and the Codex worker it gave a first piece on `m`, whose app-server is returned. */
async function aWorker(app: App): Promise<{ pm: string; worker: string; server: ScriptedCodex }> {
  const { sessionId: pm } = await app.host.createSession(
    {
      provider: 'codex',
      profileId: 'pm',
      connectionId: 'codex:sign-in',
      model: 'm',
      approvalMode: 'auto',
    },
    new RecordingSink('webContents:1'),
  )
  app.store.createAgentIdentity(
    { slug: 'worker', displayName: null, provider: 'codex' },
    { by: 'a-person' },
  )
  const given = await callAs(app.host, pm, 'give_work', {
    to: 'new',
    conversation_title: 'first',
    profile: 'worker',
    connectionId: 'codex:sign-in',
    model: 'm',
    effort: 'medium',
    title: 'first piece',
    brief: 'first piece',
    definition_of_done: 'Done.',
  })
  expect(given.outcome, JSON.stringify(given)).toBe('ok')
  const server = theWorkersServer(app)
  if (server === undefined) throw new Error('the worker did not start')
  await waitFor(() => theBrief(server, 'first piece') !== undefined, 'the first piece’s turn')
  expect(theBrief(server, 'first piece')?.['model']).toBe('m')
  return { pm, worker: given.agent as string, server }
}

const turnsEnded = (app: App, id: string): number =>
  app.store.events(id).filter((row) => row.event.type === 'turn').length

const giveMore = (app: App, pm: string, worker: string, model: string) =>
  callAs(app.host, pm, 'give_work', {
    to: worker,
    profile: 'worker',
    model,
    title: 'and then',
    brief: 'and then',
    definition_of_done: 'Done.',
  })

it('the brief of a give naming a new model starts on it in an idle Codex conversation', async () => {
  const app = anApp()
  const { pm, worker, server } = await aWorker(app)
  await waitFor(() => turnsEnded(app, worker) > 0, 'the first piece’s turn to end')

  const given = await giveMore(app, pm, worker, 'm2')
  expect(given).toMatchObject({ outcome: 'ok', runs_on: { model: 'm2' } })

  await waitFor(() => theBrief(server, 'and then') !== undefined, 'the brief’s turn')
  expect(theBrief(server, 'and then')?.['model']).toBe('m2')
})

it('the brief of a give naming a new model starts on it after a compaction queued behind a running turn', async () => {
  const app = anApp()
  const running = deferred<void>()
  app.turnsMayStart = running.promise
  const { pm, worker, server } = await aWorker(app)
  expect(turnsEnded(app, worker)).toBe(0)

  const compacted = await callAs(app.host, pm, 'compact_agent', {
    agent: worker,
    reason: 'the context is full',
  })
  expect(compacted.outcome, JSON.stringify(compacted)).toBe('ok')
  const given = await giveMore(app, pm, worker, 'm2')
  expect(given).toMatchObject({ outcome: 'ok', runs_on: { model: 'm2' } })

  running.resolve()
  await waitFor(() => theBrief(server, 'and then') !== undefined, 'the brief’s turn')
  const asked = server.requests.map((one) => one.method)
  expect(asked.indexOf('thread/compact/start')).toBeGreaterThan(-1)
  expect(asked.indexOf('thread/compact/start')).toBeLessThan(
    server.requests.findIndex((one) => one.params === theBrief(server, 'and then')),
  )
  expect(theBrief(server, 'and then')?.['model']).toBe('m2')
})

it('the brief of a give naming a new model starts on it when the give lands while a stopped conversation reopens to compact', async () => {
  const app = anApp()
  const { pm, worker } = await aWorker(app)
  await waitFor(() => turnsEnded(app, worker) > 0, 'the first piece’s turn to end')
  await app.host.close(worker, new RecordingSink('webContents:1'))
  const reopening = deferred<void>()
  app.threadsMayResume = reopening.promise
  const before = app.servers.length

  const compacted = await callAs(app.host, pm, 'compact_agent', {
    agent: worker,
    reason: 'the context is full',
  })
  expect(compacted.outcome, JSON.stringify(compacted)).toBe('ok')
  await waitFor(
    () => app.servers.slice(before).some((one) => one.asked('thread/resume') > 0),
    'the worker to be reopened for the compaction',
  )
  const giving = giveMore(app, pm, worker, 'm2')
  await waitFor(() => app.store.find(worker)?.model === 'm2', 'the give to record its model')
  reopening.resolve()
  expect(await giving).toMatchObject({ outcome: 'ok', runs_on: { model: 'm2' } })
  const server = theWorkersServer(app)
  if (server === undefined) throw new Error('the worker did not reopen')
  await waitFor(() => theBrief(server, 'and then') !== undefined, 'the brief’s turn')
  expect(server.asked('thread/compact/start')).toBe(1)
  expect(theBrief(server, 'and then')?.['model']).toBe('m2')
})

it('a model Codex refuses for the brief is told to the giver', async () => {
  const app = anApp()
  const { pm, worker, server } = await aWorker(app)
  await waitFor(() => turnsEnded(app, worker) > 0, 'the first piece’s turn to end')
  const pmServer = app.servers.find((one) => one.home.includes(`${sep}pm${sep}`))
  if (pmServer === undefined) throw new Error('the pm did not start')

  const given = await giveMore(app, pm, worker, 'm-refused')
  expect(given.outcome, JSON.stringify(given)).toBe('ok')

  await waitFor(() => theBrief(server, 'and then') !== undefined, 'the brief’s turn')
  await waitFor(
    () => pmServer.turnTexts().some((text) => text.includes('m-refused is not available')),
    'the giver to hear the refusal',
  )
})
