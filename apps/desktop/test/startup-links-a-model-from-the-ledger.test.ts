import Database from 'better-sqlite3'
import { expect, it, vi } from 'vitest'
import type { KeptPromptStart } from '../src/shared/instruction-contracts'
import type { WhatALaunchGave } from '../src/shared/what-this-agent-was-given'
import { createSessionStore } from '../src/main/db/session-store'
import { DEFAULT_PROFILE_ID } from '../src/main/profiles'
import type { ModelLinkReader, UnrecordedLaunch } from '../src/main/database/session-models'
import { modelLinkReaderIn } from '../src/main/db/session-model-reader'
import { aFakeLinkWorker, LINK_WORKER_FAILURES } from './helpers/a-fake-link-worker'
import { hostsOverAScratchDatabase } from './lib/hosts-over-a-scratch-database'

const scratch = hostsOverAScratchDatabase('brobot2-link-model-')
const conversation = 'legacy-conversation'
const older = 'fictional-older-model'
const newer = 'fictional-newer-model'

function legacyConversation(id = conversation) {
  scratch.store.create({
    id,
    provider: 'codex',
    connectionId: 'codex:sign-in',
    cwd: scratch.dir,
    approvalMode: 'ask',
    profileId: DEFAULT_PROFILE_ID,
  })
  return scratch.host()
}

function launched(promptStart: KeptPromptStart, given?: WhatALaunchGave) {
  const { store } = scratch
  store.append(
    conversation,
    store.nextOrdinal(conversation),
    { type: 'launched', promptStart, given },
    1,
  )
}

const row = () => scratch.store.whatItRunsOn(conversation)
const changes = (db = scratch.db) => db.prepare('SELECT total_changes() AS count').get()
const dataVersion = () => scratch.db.pragma('user_version', { simple: true })

it('links the newest named launch when the provider report is missing', async () => {
  const host = legacyConversation()
  launched({ model: older })
  const newest = scratch.store.nextOrdinal(conversation)
  launched({ model: newer })
  launched(
    { from: newest },
    {
      build: null,
      placement: 'first-message',
      profileFile: null,
      ownInstructionsVersion: null,
      thisConversation: null,
      files: [],
      memory: [],
      tools: { server: 'fictional-server', count: 0, sha256: '' },
      settings: [{ key: 'thread-overrides', value: ['model_reasoning_effort="high"'] }],
    },
  )
  expect(row()).toMatchObject({ model: null, reportedModel: null })

  await host.linkOlderConversations()

  expect(row()).toMatchObject({ model: newer, reasoningEffort: 'high', reportedModel: null })
  expect(dataVersion()).toBe(1)
})

it('reads the marker and skips the model scan on the next startup', async () => {
  const host = legacyConversation()
  launched({ model: older })
  await host.linkOlderConversations()
  expect(row()?.model).toBe(older)

  const queries: string[] = []
  const db = scratch.alsoClose(
    new Database(scratch.db.name, { verbose: (sql) => queries.push(String(sql)) }),
  )
  const nextHost = scratch.host({ store: createSessionStore(db) })
  queries.length = 0
  const before = changes(db)
  queries.length = 0
  await nextHost.linkOlderConversations()

  expect(queries.filter((sql) => /reported_model|model IS NULL|promptStart/.test(sql))).toEqual([])
  expect(queries).toContain('PRAGMA user_version')
  expect(row()?.model).toBe(older)
  expect(changes(db)).toEqual(before)
})

it('uses the provider report and its effort when a launch names another model', async () => {
  const host = legacyConversation()
  launched({ model: older })
  scratch.store.setReportedModel(conversation, newer, 'high')

  await host.linkOlderConversations()

  expect(row()).toMatchObject({ model: newer, reasoningEffort: 'high' })
})

it('leaves a row with no named model untouched', async () => {
  const host = legacyConversation()
  launched({ model: null })
  const before = changes()

  await host.linkOlderConversations()

  expect(row()).toMatchObject({ model: null, reasoningEffort: null })
  expect(changes()).toEqual(before)
})

it('marks an empty workspace done and leaves later rows alone', async () => {
  await scratch.host().linkOlderConversations()
  const nextHost = legacyConversation()
  launched({ model: newer })
  scratch.store.setReportedModel(conversation, older, 'high')

  await nextHost.linkOlderConversations()

  expect(row()).toMatchObject({ model: null, reasoningEffort: null })
  expect(dataVersion()).toBe(1)
})

it('logs the completed link and the next startup skip', async () => {
  const host = legacyConversation()
  launched({ model: older })
  legacyConversation('reported-conversation')
  scratch.store.setReportedModel('reported-conversation', newer, 'high')
  legacyConversation('unnamed-conversation')
  const nextHost = scratch.host()
  const logProgress = vi.fn()
  await host.linkOlderConversations(logProgress)
  await nextHost.linkOlderConversations(logProgress)

  expect(logProgress.mock.calls).toEqual([
    ['conversation model link: started'],
    [
      expect.stringMatching(
        /^conversation model link: finished, linked 1 from provider reports, 1 from launch records, 1 left unnamed, in \d+ ms$/,
      ),
    ],
    ['conversation model link: already done, skipped'],
  ])
})

it('leaves the marker unset and rolls back earlier model writes when the link fails', async () => {
  const reported = 'reported-conversation'
  legacyConversation(reported)
  scratch.store.setReportedModel(reported, newer, 'high')
  const host = legacyConversation()
  launched({ model: older })
  scratch.db.exec(`CREATE TRIGGER fictional_link_failure AFTER UPDATE OF model ON provider_session
    WHEN NEW.id = 'legacy-conversation'
    BEGIN SELECT RAISE(ABORT, 'fictional model link failed'); END`)

  await expect(host.linkOlderConversations()).rejects.toThrow('fictional model link failed')
  expect(dataVersion()).toBe(0)
  expect(row()?.model).toBeNull()
  expect(scratch.store.whatItRunsOn(reported)?.model).toBeNull()

  scratch.db.exec('DROP TRIGGER fictional_link_failure')
  await host.linkOlderConversations()

  expect(row()?.model).toBe(older)
  expect(scratch.store.whatItRunsOn(reported)?.model).toBe(newer)
  expect(dataVersion()).toBe(1)
})

/** A reader whose answer is held until the test gives it, as a slow read off the main thread is. */
function aSlowReader() {
  let answer!: (launches: readonly UnrecordedLaunch[]) => void
  let stop: ((error: Error) => void) | undefined
  const read = vi.fn(
    () =>
      new Promise<readonly UnrecordedLaunch[]>((resolve, reject) => {
        answer = resolve
        stop = reject
      }),
  )
  const reader: ModelLinkReader = { read, close: vi.fn(() => stop?.(new Error('closed'))) }
  return { reader, read, answer: (launches: readonly UnrecordedLaunch[]) => answer(launches) }
}

const namedLaunch = (model = older): UnrecordedLaunch => ({
  id: conversation,
  provider: 'codex',
  model,
  settings: null,
})

it('reads the ledger through its reader and records nothing until the read answers', async () => {
  legacyConversation()
  launched({ model: older })
  const slow = aSlowReader()
  const queries: string[] = []
  const db = scratch.alsoClose(
    new Database(scratch.db.name, { verbose: (sql) => queries.push(String(sql)) }),
  )
  const host = scratch.host({ store: createSessionStore(db), modelLinkReader: slow.reader })
  queries.length = 0
  const before = changes(db)

  const linking = host.linkOlderConversations()

  expect(slow.read).toHaveBeenCalledOnce()
  expect(queries.filter((sql) => /promptStart|json_extract/.test(sql))).toEqual([])
  expect(row()?.model).toBeNull()
  expect(dataVersion()).toBe(0)
  expect(changes(db)).toEqual(before)

  slow.answer([namedLaunch()])
  await linking

  expect(row()?.model).toBe(older)
  expect(dataVersion()).toBe(1)
})

it('leaves it not done, with nothing recorded, when the app quits while the read is pending', async () => {
  const host = legacyConversation()
  launched({ model: older })
  legacyConversation('reported-conversation')
  scratch.store.setReportedModel('reported-conversation', newer, 'high')
  const slow = aSlowReader()
  const quitting = scratch.host({ modelLinkReader: slow.reader })

  const linking = quitting.linkOlderConversations()
  const stopped = expect(linking).rejects.toThrow('closed')
  await quitting.closeAll()
  await stopped

  expect(slow.reader.close).toHaveBeenCalled()
  expect(dataVersion()).toBe(0)
  expect(row()?.model).toBeNull()
  expect(scratch.store.whatItRunsOn('reported-conversation')?.model).toBeNull()

  await host.linkOlderConversations()

  expect(row()?.model).toBe(older)
  expect(scratch.store.whatItRunsOn('reported-conversation')?.model).toBe(newer)
  expect(dataVersion()).toBe(1)
})

it('does not read through its reader once the link is recorded', async () => {
  legacyConversation()
  launched({ model: older })
  await scratch.host().linkOlderConversations()
  const slow = aSlowReader()

  await scratch.host({ modelLinkReader: slow.reader }).linkOlderConversations()

  expect(slow.read).not.toHaveBeenCalled()
})

it('keeps what a person named while the read was pending, and links the rest', async () => {
  legacyConversation()
  launched({ model: older })
  legacyConversation('named-conversation')
  const slow = aSlowReader()
  const linking = scratch.host({ modelLinkReader: slow.reader }).linkOlderConversations()

  scratch.store.setModel('named-conversation', newer)
  slow.answer([namedLaunch(), { ...namedLaunch(older), id: 'named-conversation' }])
  await linking

  expect(row()?.model).toBe(older)
  expect(scratch.store.whatItRunsOn('named-conversation')?.model).toBe(newer)
})

it.each(LINK_WORKER_FAILURES)(
  'ends the link, recording nothing and leaving it not done, when its worker %s',
  async (how) => {
    const host = legacyConversation()
    launched({ model: older })
    const fake = aFakeLinkWorker(how)
    const failing = scratch.host({
      modelLinkReader: modelLinkReaderIn(() => fake.worker),
      modelLinkDeadlineMs: 100,
    })

    await expect(failing.linkOlderConversations()).rejects.toThrow()

    if (how === 'never answers') expect(fake.terminate).toHaveBeenCalled()
    expect(dataVersion()).toBe(0)
    expect(row()?.model).toBeNull()

    await host.linkOlderConversations()

    expect(row()?.model).toBe(older)
    expect(dataVersion()).toBe(1)
  },
  5000,
)

it('says in words that the link did not finish when its worker never answers', async () => {
  legacyConversation()
  launched({ model: older })
  const logProgress = vi.fn()
  const failing = scratch.host({
    modelLinkReader: modelLinkReaderIn(() => aFakeLinkWorker('never answers').worker),
    modelLinkDeadlineMs: 50,
  })

  await expect(failing.linkOlderConversations(logProgress)).rejects.toThrow(
    /did not answer in time/,
  )

  expect(logProgress.mock.calls).toEqual([['conversation model link: started']])
})
