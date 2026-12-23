import { afterEach, describe, expect, it, vi } from 'vitest'
import { SignInReopens } from '../src/main/runtime/host-split/signin-reopens'
import type { HostedSession } from '../src/main/runtime/host-split/hosted-session'
import { ReopenQueue } from '../src/main/runtime/reopen-queue'
import { createLaunchRegistry } from '../src/main/runtime/launch-registry'
import { captureLog } from './lib/log-file'

const RENEWED_AT = 1_000
const NOTHING = { jobs: [], dropped: 0 }

/** A live conversation as the reopen pass reads it; only what the pass looks at is real. */
function aConversation(
  id: string,
  facts: {
    lifeSince?: number
    login?: 'old' | 'current'
    status?: string
    background?: { running: unknown[]; dropped: number }
    scheduled?: { jobs: unknown[]; dropped: number }
    connection?: string
    grantedForTheConversation?: true
  } = {},
): HostedSession {
  return {
    id,
    provider: 'claude',
    connection: { id: facts.connection ?? 'claude:sign-in' },
    lifeSince: facts.lifeSince ?? 500,
    handle: {
      status: () => facts.status ?? 'idle',
      settings: { planMode: { requested: false } },
      checkSignIn: async () => facts.login !== 'current',
    },
    holdingQueue: 0,
    handingOver: [],
    background: facts.background ?? { running: [], dropped: 0 },
    scheduled: facts.scheduled ?? NOTHING,
    sink: { alive: true, aPersonIsBehindIt: false },
    nextConnectionPick: () => undefined,
    ...(facts.grantedForTheConversation ? { grantedForTheConversation: true } : {}),
  } as unknown as HostedSession
}

function aHost(sessions: HostedSession[], resumeFails: ReadonlySet<string> = new Set()) {
  const calls: string[] = []
  const slots = new Map(sessions.map((session) => [session.id, { session }]))
  const reopens = new SignInReopens(
    // The program's login reaches the sign-in connection only, not an API key.
    () => ({ door: { reachedByTheProgramLogin: () => new Set(['claude:sign-in']) } }) as never,
    {
      slots: () => slots,
      launches: () => createLaunchRegistry(),
      signInReopens: () => new ReopenQueue(),
      keptStopped: () => false,
      timedReopen: (_phase: string, work: () => unknown) => work(),
      somethingIsOnItsWayTo: () => false,
      close: async (id: string) => {
        calls.push(`close ${id}`)
      },
      resumeSession: async (id: string, _sink: unknown, _key: unknown, because?: string) => {
        calls.push(`resume ${id} ${because ?? 'with no reason said'}`)
        if (resumeFails.has(id)) throw new Error('fictional resume refusal')
        slots.set(id, { session: aConversation(id, { login: 'current' }) })
      },
    } as never,
  )
  return { reopens, calls }
}

describe('a renewed login moves the idle conversations that hold the old one', () => {
  afterEach(() => vi.restoreAllMocks())

  it('closes and resumes an idle conversation on the old login, saying nothing of it', async () => {
    const { reopens, calls } = aHost([aConversation('idle')])
    await reopens.reopenTheIdleOnTheNewLogin('claude', RENEWED_AT)
    // No reason: a reopen with one draws a line in the conversation, and this one is for nobody to see.
    expect(calls).toEqual(['close idle', 'resume idle with no reason said'])
  })

  it('reopens an idle conversation once, however many conversations recover after the renewal', async () => {
    const { reopens, calls } = aHost([aConversation('one'), aConversation('two')])
    await Promise.all([
      reopens.reopenTheIdleOnTheNewLogin('claude', RENEWED_AT),
      reopens.reopenTheIdleOnTheNewLogin('claude', RENEWED_AT),
    ])
    await reopens.reopenTheIdleOnTheNewLogin('claude', RENEWED_AT)
    expect(calls.filter((call) => call.startsWith('close'))).toEqual(['close one', 'close two'])
  })

  it('says in the log, and only there, which conversations it could not reopen', async () => {
    const log = await captureLog()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { reopens } = aHost(
      [aConversation('fine'), aConversation('refused')],
      new Set(['refused']),
    )
    await reopens.reopenTheIdleOnTheNewLogin('claude', RENEWED_AT)
    expect(warn.mock.calls.map((call) => String(call[0]))).toEqual([
      'runtime host could not reopen refused on the renewed login: fictional resume refusal',
    ])
    expect((await log.lines()).join()).toContain(
      'the claude login was renewed; 1 idle conversations reopened on it, 0 left as they were (busy, holding work or approvals, or not found on the old one), 1 could not be reopened',
    )
    await log.close()
  })

  it('leaves alone a conversation with a turn, background work or a scheduled job', async () => {
    const { reopens, calls } = aHost([
      aConversation('running', { status: 'running' }),
      aConversation('background', { background: { running: [{ id: 'bg' }], dropped: 0 } }),
      aConversation('scheduled', { scheduled: { jobs: [{ id: 'job' }], dropped: 0 } }),
    ])
    await reopens.reopenTheIdleOnTheNewLogin('claude', RENEWED_AT)
    expect(calls).toEqual([])
  })

  it('leaves alone a conversation that becomes busy while its login is read', async () => {
    const facts = { status: 'idle' }
    const session = aConversation('busy', facts)
    session.handle.checkSignIn = async () => {
      facts.status = 'running'
      return true
    }
    const { reopens, calls } = aHost([session])
    await reopens.reopenTheIdleOnTheNewLogin('claude', RENEWED_AT)
    expect(calls).toEqual([])
  })

  it('leaves alone a conversation holding “Allow for this conversation” approvals, which a reopen would end', async () => {
    const { reopens, calls } = aHost([
      aConversation('granted', { grantedForTheConversation: true }),
    ])
    await reopens.reopenTheIdleOnTheNewLogin('claude', RENEWED_AT)
    expect(calls).toEqual([])
  })

  it('leaves alone a conversation that began after the renewal, one already on the new login, and one on a key', async () => {
    const { reopens, calls } = aHost([
      aConversation('newer', { lifeSince: RENEWED_AT }),
      aConversation('moved', { login: 'current' }),
      aConversation('on-a-key', { connection: 'claude:api-key' }),
    ])
    await reopens.reopenTheIdleOnTheNewLogin('claude', RENEWED_AT)
    expect(calls).toEqual([])
  })

  it('does nothing where a login change reaches only the lives on that sign-in', async () => {
    const idle = { ...aConversation('idle'), provider: 'codex' } as HostedSession
    const { reopens, calls } = aHost([idle])
    await reopens.reopenTheIdleOnTheNewLogin('codex', RENEWED_AT)
    expect(calls).toEqual([])
  })

  it('says in the log file, once a round, how many it reopened and how many it left', async () => {
    const log = await captureLog()
    const { reopens } = aHost([
      aConversation('one'),
      aConversation('two'),
      aConversation('busy', { status: 'running' }),
      aConversation('granted', { grantedForTheConversation: true }),
    ])
    await reopens.reopenTheIdleOnTheNewLogin('claude', RENEWED_AT)
    await reopens.reopenTheIdleOnTheNewLogin('claude', RENEWED_AT)
    const why = '(busy, holding work or approvals, or not found on the old one)'
    expect(
      (await log.lines(2)).map((line) => line.slice(line.indexOf('the claude')).trimEnd()),
    ).toEqual([
      `the claude login was renewed; 2 idle conversations reopened on it, 2 left as they were ${why}`,
      `the claude login was renewed; 0 idle conversations reopened on it, 4 left as they were ${why}`,
    ])
    await log.close()
  })
})
