import { expect, it } from 'vitest'
import type { KeptPromptStart } from '../src/shared/instruction-contracts'
import type { WhatALaunchGave } from '../src/shared/what-this-agent-was-given'
import { DEFAULT_PROFILE_ID } from '../src/main/profiles'
import { hostsOverAScratchDatabase } from './lib/hosts-over-a-scratch-database'

const scratch = hostsOverAScratchDatabase('brobot2-link-model-')
const conversation = 'legacy-conversation'
const older = 'fictional-older-model'
const newer = 'fictional-newer-model'

function legacyConversation() {
  scratch.store.create({
    id: conversation,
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
const changes = () => scratch.db.prepare('SELECT total_changes() AS count').get()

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
})

it('preserves the model linked at the first startup and writes nothing on the next', () => {
  const host = legacyConversation()
  launched({ model: older })
  host.linkOlderConversations()
  expect(row()?.model).toBe(older)

  launched({ model: newer })
  const before = changes()
  scratch.host().linkOlderConversations()

  expect(row()?.model).toBe(older)
  expect(changes()).toEqual(before)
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
