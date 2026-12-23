import { listingOf } from '../lib/listing-of'
import type { TranscriptEvent } from '../../src/shared/conversation-events'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { answerTheCatalogue } from './answered-catalogue'
import { nextTick, type Component } from 'vue'
import ConversationPane from '../../src/renderer/src/components/ConversationPane.vue'
import SessionDrawer from '../../src/renderer/src/components/SessionDrawer.vue'
import {
  forgetProfileSignIns,
  useProfileSignIn,
} from '../../src/renderer/src/composables/useProfileSignIn'
import type { AuthState, CreatedSession } from '../../src/shared/runtime-ipc'
import { CAPABILITY_FIXTURE } from '../provider-capability-fixture'
import { drawerProps, META, mount, paneProps, record, unmountAll } from './harness'

/**
 * An agent's own profile sign-in, renewed where the person reads that it expired: in its
 * conversation, under the refusal, and on its card. The gestures name that agent's profile, never
 * the default one.
 */

const PROFILE = 'bakery-builder'
const EXPIRED = {
  state: 'stale',
  reason: "This profile's Codex sign-in has expired and can no longer start a turn.",
} as const

const SESSION: CreatedSession = {
  ...META,
  provider: 'codex',
  profileId: PROFILE,
  ref: { ...META.ref!, provider: 'codex' },
}

function theBridge() {
  const runtime = {
    checkProviderAuth: vi.fn<(input?: { probe?: boolean }) => Promise<AuthState>>(
      async () => EXPIRED,
    ),
    signInProvider: vi.fn(async () => ({ success: true, state: EXPIRED, detail: null })),
    reprovisionProviderAuth: vi.fn(async () => 'replaced'),
    cancelProviderSignIn: vi.fn(async () => undefined),
    listResumable: async () => [],
    listUnresumable: async () => [],
    listConversations: listingOf(async () => []),
  }
  ;(window as unknown as { api: unknown }).api = { runtime }
  return runtime
}

const settled = async (): Promise<void> => {
  for (let i = 0; i < 4; i += 1) {
    await nextTick()
    await new Promise((done) => setTimeout(done, 0))
  }
}

afterEach(() => {
  unmountAll()
  forgetProfileSignIns()
})

beforeAll(async () => {
  await answerTheCatalogue()
})

describe('an agent’s expired sign-in, renewed where it is read', () => {
  it('the conversation Check again probes Claude and clears the panel without sending a turn', async () => {
    const runtime = theBridge()
    runtime.checkProviderAuth.mockImplementation(
      async (input?: { probe?: boolean }): Promise<AuthState> =>
        input?.probe
          ? { state: 'usable', login: 'account', expiresAt: null }
          : { state: 'stale', reason: 'Claude refused the current sign-in.' },
    )
    const r = record([])
    r.meta = { ...SESSION, provider: 'claude', ref: { ...META.ref!, provider: 'claude' } }
    r.error = 'A previous turn could not run.'
    const send = vi.fn()
    const m = mount(
      ConversationPane as Component,
      paneProps({ record: r, capabilities: CAPABILITY_FIXTURE, onSend: send }),
    )
    await settled()
    expect(runtime.checkProviderAuth).toHaveBeenCalledExactlyOnceWith({
      provider: 'claude',
      profileId: PROFILE,
    })
    m.q('sign-in-check').click()
    await settled()
    expect(runtime.checkProviderAuth).toHaveBeenLastCalledWith({
      provider: 'claude',
      profileId: PROFILE,
      probe: true,
    })
    expect(m.host.querySelector('[data-cy="sign-in-panel"]')).toBeNull()
    expect(send).not.toHaveBeenCalled()
  })

  it.each([true, false])(
    'the renewal advice matches whether continuation was sent: %s',
    async (continued) => {
      theBridge()
      const events: TranscriptEvent[] = [
        { type: 'session', state: 'started', ref: { ...META.ref!, provider: 'claude' } },
        { type: 'user_turn', text: 'Read the fictional menu.' },
        { type: 'error', message: 'Sign in again.', fatal: true, cause: 'auth' },
        { type: 'turn', state: 'failed', loginRefused: true },
        { type: 'reopened', because: 'the-sign-in-was-renewed' },
      ]
      if (continued)
        events.push({
          type: 'user_turn',
          text: 'Continue answering the last message.',
          attribution: 'app_authored',
          appNotice: 'a-turn-continued-after-sign-in',
        })
      const r = record(events)
      r.meta = { ...SESSION, provider: 'claude', ref: { ...META.ref!, provider: 'claude' } }
      const m = mount(
        ConversationPane as Component,
        paneProps({ record: r, capabilities: CAPABILITY_FIXTURE }),
      )
      await settled()
      if (continued) {
        expect(m.host.textContent).toContain('Claude sign-in changed. The agent is carrying on.')
        expect(m.host.textContent).not.toContain('Send your message again')
        expect(m.host.textContent).not.toContain('Sign in again.')
      } else {
        expect(m.host.textContent).toContain('Send your message again to continue.')
        expect(m.host.textContent).not.toContain('The agent is carrying on.')
      }
      expect(r.transcript.items.filter((item) => item.kind === 'user')).toHaveLength(1)
    },
  )

  it('🔴 its conversation shows the sign-in panel under the refusal, for its own profile', async () => {
    const runtime = theBridge()
    const r = record([])
    r.meta = SESSION
    r.error = EXPIRED.reason
    const m = mount(
      ConversationPane as Component,
      paneProps({ record: r, capabilities: CAPABILITY_FIXTURE }),
      { width: 1200, height: 900 },
    )
    await settled()

    expect(runtime.checkProviderAuth).toHaveBeenCalledWith({
      provider: 'codex',
      profileId: PROFILE,
    })
    const strip = m.q('pane-sign-in')
    expect(strip.querySelector('[data-cy="sign-in-panel"]')).not.toBeNull()

    strip.querySelector<HTMLElement>('[data-cy="sign-in-start"]')!.click()
    await settled()
    expect(runtime.signInProvider).toHaveBeenCalledWith({ provider: 'codex', profileId: PROFILE })

    strip.querySelector<HTMLElement>('[data-cy="sign-in-reprovision"]')!.click()
    await settled()
    expect(runtime.reprovisionProviderAuth).toHaveBeenCalledWith({
      provider: 'codex',
      profileId: PROFILE,
    })
  })

  it('🔴 a message its provider refused shows the panel too, under what says so', async () => {
    const runtime = theBridge()
    const refused = (onAKey: boolean) => {
      const r = record([
        { type: 'session', state: 'started', ref: SESSION.ref! },
        { type: 'user_turn', text: 'Read the fictional menu.' },
        {
          type: 'error',
          message: 'Your access token could not be refreshed. Please log out and sign in again.',
          fatal: false,
          cause: 'auth',
          ...(onAKey ? { onAKey: true as const } : {}),
          presentation: {
            message: onAKey
              ? 'Key refused. Check its balance or switch connection.'
              : 'Codex refused this sign-in. Sign in again in Settings → Providers.',
            level: 'error',
            terminal: false,
            repeat: 'each',
          },
        },
        { type: 'turn', state: 'failed', loginRefused: true },
      ] satisfies TranscriptEvent[])
      r.meta = SESSION
      return mount(
        ConversationPane as Component,
        paneProps({ record: r, capabilities: CAPABILITY_FIXTURE }),
        { width: 1200, height: 900 },
      )
    }
    const onAKey = refused(true)
    await settled()
    expect(runtime.checkProviderAuth).not.toHaveBeenCalled()
    expect(onAKey.host.querySelector('[data-cy="pane-sign-in"]')).toBeNull()

    const m = refused(false)
    await settled()
    expect(m.q('notice-error').innerText).toContain(
      'Codex refused this sign-in. Sign in again in Settings → Providers.',
    )
    expect(runtime.checkProviderAuth).toHaveBeenCalledExactlyOnceWith({
      provider: 'codex',
      profileId: PROFILE,
    })
    m.q('pane-sign-in').querySelector<HTMLElement>('[data-cy="sign-in-start"]')!.click()
    await settled()
    expect(runtime.signInProvider).toHaveBeenCalledWith({ provider: 'codex', profileId: PROFILE })
  })

  it.each([
    { provider: 'codex', width: 390, from: 24, wide: 342 },
    { provider: 'codex', width: 1200, from: 220, wide: 760 },
    { provider: 'claude', width: 390, from: 24, wide: 342 },
    { provider: 'claude', width: 1200, from: 220, wide: 760 },
  ] as const)(
    'the $provider panel is as wide as the message box and sits right above it, $width px wide',
    async ({ provider, width, from, wide }) => {
      theBridge()
      const r = record([])
      r.meta = { ...SESSION, provider, ref: { ...META.ref!, provider } }
      r.error = EXPIRED.reason
      const m = mount(
        ConversationPane as Component,
        paneProps({ record: r, capabilities: CAPABILITY_FIXTURE }),
        { width, height: 900 },
      )
      await settled()
      const place = (el: Element) => {
        const box = el.getBoundingClientRect()
        return { from: box.left - m.host.getBoundingClientRect().left, wide: box.width }
      }
      expect(place(m.host.querySelector('.composer')!)).toEqual({ from, wide })
      expect(place(m.q('pane-sign-in').querySelector('.sign-in-panel')!)).toEqual({ from, wide })
    },
  )

  it('⚑ the control: with no refusal on screen it asks nothing and draws nothing', async () => {
    const runtime = theBridge()
    const r = record([])
    r.meta = SESSION
    const m = mount(
      ConversationPane as Component,
      paneProps({ record: r, capabilities: CAPABILITY_FIXTURE }),
      { width: 1200, height: 900 },
    )
    await settled()
    expect(runtime.checkProviderAuth).not.toHaveBeenCalled()
    expect(m.host.querySelector('[data-cy="pane-sign-in"]')).toBeNull()
  })

  it('🔴 its agent card shows the same panel, and its gesture names the agent’s profile', async () => {
    const runtime = theBridge()
    // The conversation has already learned the sign-in expired; the card reads the same answer.
    await useProfileSignIn('codex', PROFILE).check()
    const m = mount(
      SessionDrawer as never,
      drawerProps({ session: SESSION, capabilities: CAPABILITY_FIXTURE, tab: 'open' }),
      { width: 560, height: 900 },
    )
    await settled()

    const card = m.q('card-sign-in')
    expect(card.querySelector('[data-cy="sign-in-panel"]')).not.toBeNull()
    card.querySelector<HTMLElement>('[data-cy="sign-in-start"]')!.click()
    await settled()
    expect(runtime.signInProvider).toHaveBeenCalledWith({ provider: 'codex', profileId: PROFILE })
  })

  /** What the host answers for one sign-in: the plain check, then what a press asks. */
  function answering(state: AuthState, probed: AuthState) {
    const runtime = theBridge()
    runtime.checkProviderAuth.mockImplementation(async (input?: { probe?: boolean }) =>
      input?.probe ? probed : state,
    )
    return runtime
  }
  const REFUSED: AuthState = { state: 'stale', reason: 'Claude refused the current sign-in.' }
  const SIGNED_OUT: AuthState = { state: 'absent', reason: 'Not signed in.', why: 'no-login' }
  const COULD_NOT: AuthState = { state: 'unknown', reason: 'Claude Code could not check.' }
  const CLAUDE: CreatedSession = {
    ...SESSION,
    provider: 'claude',
    ref: { ...META.ref!, provider: 'claude' },
  }
  const onTheCard = () =>
    mount(
      SessionDrawer as never,
      drawerProps({ session: CLAUDE, capabilities: CAPABILITY_FIXTURE, tab: 'open' }),
      { width: 560, height: 900 },
    )
  const inTheConversation = () => {
    const r = record([])
    r.meta = CLAUDE
    r.error = 'A previous turn could not run.'
    return mount(
      ConversationPane as Component,
      paneProps({ record: r, capabilities: CAPABILITY_FIXTURE }),
    )
  }

  it.each([
    ['card-sign-in', onTheCard],
    ['pane-sign-in', inTheConversation],
  ])(
    'Check again in %s asks the provider’s program about a refused sign-in',
    async (where, open) => {
      const runtime = answering(REFUSED, { state: 'usable', login: 'account', expiresAt: null })
      await useProfileSignIn('claude', PROFILE).check()
      const m = open()
      await settled()
      m.q(where).querySelector<HTMLElement>('[data-cy="sign-in-check"]')!.click()
      await settled()
      expect(runtime.checkProviderAuth).toHaveBeenLastCalledWith({
        provider: 'claude',
        profileId: PROFILE,
        probe: true,
      })
      expect(m.host.querySelector('[data-cy="sign-in-panel"]')).toBeNull()
    },
  )

  it.each([
    ['card-sign-in', onTheCard],
    ['pane-sign-in', inTheConversation],
  ])(
    'Check again in %s keeps the offer when the program could not say either',
    async (where, open) => {
      answering(REFUSED, COULD_NOT)
      await useProfileSignIn('claude', PROFILE).check()
      const m = open()
      await settled()
      const panel = m.q(where).querySelector('[data-cy="sign-in-panel"]')
      m.q(where).querySelector<HTMLElement>('[data-cy="sign-in-check"]')!.click()
      await settled()
      // The same panel all along, so it never went away in between.
      expect(m.q(where).querySelector('[data-cy="sign-in-panel"]')).toBe(panel)
      expect(m.q(where).textContent).toContain('Sign-in no longer works.')
    },
  )

  it.each([
    ['card-sign-in', onTheCard],
    ['pane-sign-in', inTheConversation],
  ])('Check again in %s keeps the offer to sign in while signed out', async (where, open) => {
    const runtime = answering(SIGNED_OUT, COULD_NOT)
    await useProfileSignIn('claude', PROFILE).check()
    const m = open()
    await settled()
    m.q(where).querySelector<HTMLElement>('[data-cy="sign-in-check"]')!.click()
    await settled()
    expect(runtime.checkProviderAuth).toHaveBeenLastCalledWith({
      provider: 'claude',
      profileId: PROFILE,
    })
    expect(m.q(where).querySelector('[data-cy="sign-in-panel"]')).not.toBeNull()
  })
})
