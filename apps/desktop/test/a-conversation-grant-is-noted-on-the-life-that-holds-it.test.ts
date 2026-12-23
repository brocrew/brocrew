import { describe, expect, it } from 'vitest'
import { ProviderAnswers } from '../src/main/runtime/host-split/provider-answers'
import type { HostedSession } from '../src/main/runtime/host-split/hosted-session'
import { THE_APP_ITSELF } from '../src/main/runtime/conversation-caller'

/** A live conversation with one open card, answered through the host's own answer path. */
async function answer(outcome: 'allow' | 'allow_for_session' | 'allow_all_for_session' | 'deny') {
  const session = {
    id: 'conversation',
    openCards: new Map([['card', { ordinal: 1 }]]),
    answersWithoutWord: new Map(),
    cancelsThatStopNothing: new Set<string>(),
    handle: {
      respondPermission: async () => {},
      settings: { planMode: { effective: false, requested: false } },
    },
    planAsRecorded: false,
  } as unknown as HostedSession
  const answers = new ProviderAnswers(() => ({}) as never, {
    aPersonsAnswerComesTooLate: () => null,
    requireToAnswer: () => session,
    interruptWaitMs: () => 1_000,
    isCurrentLife: () => true,
    publishOurs: () => {},
    publishStateIfChanged: () => {},
    theWorldMoved: () => {},
  } as never)
  await answers.respondPermission('conversation', 'card', { outcome }, THE_APP_ITSELF)
  return session
}

describe('a conversation grant is noted on the life that holds it', () => {
  it.each(['allow_for_session', 'allow_all_for_session'] as const)(
    'notes %s, which the provider keeps only until the process ends',
    async (outcome) => {
      expect((await answer(outcome)).grantedForTheConversation).toBe(true)
    },
  )

  it.each(['allow', 'deny'] as const)('notes nothing for %s', async (outcome) => {
    expect((await answer(outcome)).grantedForTheConversation).toBeUndefined()
  })
})
