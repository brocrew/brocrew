import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Provider } from '@brobot2/shared'
import type { TranscriptEvent } from '../src/shared/conversation-events'
import type { UserTurnEvent } from '../src/shared/human-answer-contracts'
import type { SessionStore } from '../src/main/db/session-store'
import type { RuntimeHost } from '../src/main/runtime/runtime-host'
import { conversationBlock } from '../src/main/runtime/instructions'
import { aHostOverScriptedCodex, waitFor, Window } from './lib/scripted-codex-host'

/**
 * Provider separation S26/S27 · the leads a thread holds follow the kept launch's own placement.
 *
 * A launch kept its placement when it ran. Reading one of its messages later (S26), or reusing its
 * kept prompt on a reopen (S27), must not depend on the placement today's descriptor declares: a
 * descriptor that now says system-prompt would hide leads a kept first-message launch handed over,
 * or owe again a lead its thread still holds; one that says first-message would read leads for a
 * launch whose text sat in the system prompt.
 */

const descriptor = vi.hoisted(() => ({ systemPromptNow: false }))
vi.mock('@brobot2/shared', async (importOriginal) => {
  const real = await importOriginal<typeof import('@brobot2/shared')>()
  return {
    ...real,
    providerDescriptor: (provider: Provider) => {
      const now = real.providerDescriptor(provider)
      return descriptor.systemPromptNow ? { ...now, contextPlacement: 'system-prompt' } : now
    },
  }
})

const text = '## Your work\n\nA kept lead.'
const spans = [{ whose: 'factory' as const, heading: 'Your work', start: 0, end: text.length }]
const composed = { text, sections: spans }
const whole = conversationBlock(text)

/** Every launch composes the same lead for this conversation, in front of its first message. */
const readInstructions = () => ({
  instructions: {
    injected: [],
    agentMemory: [],
    provider: [],
    refused: [],
    note: '',
    recallsReported: true,
    writesReported: true,
    composed: null,
    thisConversation: { text, spans },
  },
  systemHint: undefined,
  firstTurnLead: whole,
})

let userData: string
let host: RuntimeHost
let store: SessionStore
let db: ReturnType<typeof aHostOverScriptedCodex>['db']
let leadReads: string[]

beforeEach(() => {
  userData = mkdtempSync(join(tmpdir(), 'brobot2-kept-placement-'))
  ;({ host, store, db } = aHostOverScriptedCodex(userData, { readInstructions }))
  leadReads = []
  const read = store.threadLeadRows!.bind(store)
  store.threadLeadRows = (sessionId, ...rest) => {
    leadReads.push(sessionId)
    return read(sessionId, ...rest)
  }
})

afterEach(async () => {
  descriptor.systemPromptNow = false
  await host.closeAll()
  db.close()
  rmSync(userData, { recursive: true, force: true })
})

/** A Codex conversation whose kept launch says `placement`, then a message that led with it. */
async function aKeptLaunchAndItsMessage(
  placement: 'system-prompt' | 'first-message',
): Promise<{ id: string; at: number }> {
  const { sessionId: id } = await host.createSession(
    { provider: 'codex', approvalMode: 'ask', cwd: userData },
    new Window('webContents:1'),
  )
  const given = { placement, thisConversation: composed, files: [], memory: [] }
  store.append(
    id,
    store.nextOrdinal(id),
    { type: 'launched', given } as unknown as TranscriptEvent,
    Date.now(),
  )
  const at = store.nextOrdinal(id)
  const sent = `${whole}\n\nhello`
  const lead = { is: 'whole', chars: whole.length }
  store.append(
    id,
    at,
    { type: 'user_turn', text: 'hello', sent, lead } as TranscriptEvent,
    Date.now(),
  )
  return { id, at }
}

describe('the per-message read follows the kept launch placement', () => {
  it('🔴 a kept first-message launch is read for its leads while today says system-prompt', async () => {
    const { id, at } = await aKeptLaunchAndItsMessage('first-message')
    descriptor.systemPromptNow = true
    await host.whatTheModelGot(id, at)
    expect(leadReads).toContain(id)
  })

  it('🔴 a kept system-prompt launch is not read for leads while today says first-message', async () => {
    const { id, at } = await aKeptLaunchAndItsMessage('system-prompt')
    await host.whatTheModelGot(id, at)
    expect(leadReads).not.toContain(id)
  })

  it('a kept first-message launch is read for its leads when today agrees', async () => {
    const { id, at } = await aKeptLaunchAndItsMessage('first-message')
    await host.whatTheModelGot(id, at)
    expect(leadReads).toContain(id)
  })
})

describe('a reopen follows the placement of the prompt it reuses', () => {
  const messages = (id: string): UserTurnEvent[] =>
    store.events(id).flatMap(({ event }) => (event.type === 'user_turn' ? [event] : []))

  const said = async (id: string, words: string, window: Window): Promise<UserTurnEvent> => {
    const before = messages(id).length
    await host.send(id, words, window)
    await waitFor(() => messages(id).length === before + 1, `the message "${words}"`)
    return messages(id).at(-1)!
  }

  it('🔴 a kept first-message prompt reused while today says system-prompt owes no lead its thread holds', async () => {
    const window = new Window('webContents:1')
    const { sessionId: id } = await host.createSession(
      { provider: 'codex', approvalMode: 'ask', cwd: userData },
      window,
    )
    expect((await said(id, 'hello', window)).lead?.is).toBe('whole')
    await host.close(id, window)
    descriptor.systemPromptNow = true
    await host.resumeSession(id, window)
    expect((await said(id, 'again', window)).lead).toBeUndefined()
  })

  it('a kept first-message prompt reused when today agrees owes no lead its thread holds', async () => {
    const window = new Window('webContents:1')
    const { sessionId: id } = await host.createSession(
      { provider: 'codex', approvalMode: 'ask', cwd: userData },
      window,
    )
    expect((await said(id, 'hello', window)).lead?.is).toBe('whole')
    await host.close(id, window)
    await host.resumeSession(id, window)
    expect((await said(id, 'again', window)).lead).toBeUndefined()
  })
})
