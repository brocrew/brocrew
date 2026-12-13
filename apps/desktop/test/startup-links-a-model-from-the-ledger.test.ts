import Database from 'better-sqlite3'
import { expect, it, vi } from 'vitest'
import type { KeptPromptStart } from '../src/shared/instruction-contracts'
import type { WhatALaunchGave } from '../src/shared/what-this-agent-was-given'
import { createSessionStore } from '../src/main/db/session-store'
import * as logging from '../src/main/logging/log'
import { DEFAULT_PROFILE_ID } from '../src/main/profiles'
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

it('links the newest named launch when the provider report is missing', () => {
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

  host.linkOlderConversations()

  expect(row()).toMatchObject({ model: newer, reasoningEffort: 'high', reportedModel: null })
  expect(dataVersion()).toBe(1)
})

it('reads the marker and skips the model scan on the next startup', () => {
  const host = legacyConversation()
  launched({ model: older })
  host.linkOlderConversations()
  expect(row()?.model).toBe(older)

  const queries: string[] = []
  const db = scratch.alsoClose(
    new Database(scratch.db.name, { verbose: (sql) => queries.push(String(sql)) }),
  )
  const nextHost = scratch.host({ store: createSessionStore(db) })
  queries.length = 0
  const before = changes(db)
  queries.length = 0
  nextHost.linkOlderConversations()

  expect(queries.filter((sql) => /reported_model|model IS NULL|promptStart/.test(sql))).toEqual([])
  expect(queries).toContain('PRAGMA user_version')
  expect(row()?.model).toBe(older)
  expect(changes(db)).toEqual(before)
})

it('uses the provider report and its effort when a launch names another model', () => {
  const host = legacyConversation()
  launched({ model: older })
  scratch.store.setReportedModel(conversation, newer, 'high')

  host.linkOlderConversations()

  expect(row()).toMatchObject({ model: newer, reasoningEffort: 'high' })
})

it('leaves a row with no named model untouched', () => {
  const host = legacyConversation()
  launched({ model: null })
  const before = changes()

  host.linkOlderConversations()

  expect(row()).toMatchObject({ model: null, reasoningEffort: null })
  expect(changes()).toEqual(before)
})

it('marks an empty workspace done and leaves later rows alone', () => {
  scratch.host().linkOlderConversations()
  const nextHost = legacyConversation()
  launched({ model: newer })
  scratch.store.setReportedModel(conversation, older, 'high')

  nextHost.linkOlderConversations()

  expect(row()).toMatchObject({ model: null, reasoningEffort: null })
  expect(dataVersion()).toBe(1)
})

it('logs the completed link and the next startup skip', () => {
  const host = legacyConversation()
  launched({ model: older })
  legacyConversation('reported-conversation')
  scratch.store.setReportedModel('reported-conversation', newer, 'high')
  legacyConversation('unnamed-conversation')
  const nextHost = scratch.host()
  const info = vi.spyOn(logging, 'logInfo').mockImplementation(() => {})
  try {
    host.linkOlderConversations()
    nextHost.linkOlderConversations()

    expect(info.mock.calls).toEqual([
      ['database', 'conversation model link: started'],
      [
        'database',
        expect.stringMatching(
          /^conversation model link: finished, linked 1 from provider reports, 1 from launch records, 1 left unnamed, in \d+ ms$/,
        ),
      ],
      ['database', 'conversation model link: already done, skipped'],
    ])
  } finally {
    info.mockRestore()
  }
})

it('leaves the marker unset and rolls back earlier model writes when the link fails', () => {
  const reported = 'reported-conversation'
  legacyConversation(reported)
  scratch.store.setReportedModel(reported, newer, 'high')
  const host = legacyConversation()
  launched({ model: older })
  scratch.db.exec(`CREATE TRIGGER fictional_link_failure AFTER UPDATE OF model ON provider_session
    WHEN NEW.id = 'legacy-conversation'
    BEGIN SELECT RAISE(ABORT, 'fictional model link failed'); END`)

  expect(() => host.linkOlderConversations()).toThrow('fictional model link failed')
  expect(dataVersion()).toBe(0)
  expect(row()?.model).toBeNull()
  expect(scratch.store.whatItRunsOn(reported)?.model).toBeNull()

  scratch.db.exec('DROP TRIGGER fictional_link_failure')
  host.linkOlderConversations()

  expect(row()?.model).toBe(older)
  expect(scratch.store.whatItRunsOn(reported)?.model).toBe(newer)
  expect(dataVersion()).toBe(1)
})
