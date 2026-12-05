import { createModelLists } from '../lib/provider-launch-fixture'
import { providerDescriptor } from '@brobot2/shared'
import { afterEach, describe, expect, it } from 'vitest'
import { defineComponent, h, nextTick, reactive } from 'vue'
import KeptRules from '../../src/renderer/src/components/KeptRules.vue'
import ProviderCard from '../../src/renderer/src/components/ProviderCard.vue'

import { PROVIDER_PARTS, type ProviderPart } from '../../src/renderer/src/lib/provider-parts'
import { providersBridge } from '../../look/fixtures/providers'
import { CAPABILITY_FIXTURE } from '../provider-capability-fixture'
import { mount, unmountAll, visible, type Mounted } from './harness'

/**
 * A part of a provider's Details a person folded opens itself when it has something new to say: a
 * warning that arrives while it is folded, as Kept rules does for a refusal or a failed read.
 * Words already seen stay folded if the person folds them again, and a quiet answer stays folded.
 * Sign-in details remain visible within their connection without a fold.
 * Fictional data and fictional refusals only: no provider, account or key is anybody's.
 */

const NOW = Date.now()
const KEPT_KEY = 'brobot2.providers.open.kept-rules'

afterEach(() => {
  unmountAll()
  localStorage.removeItem(KEPT_KEY)
  Reflect.deleteProperty(window, 'api')
})

/** A promise the test settles by hand, for an answer that arrives after a fold. */
function deferred<T>(): {
  promise: Promise<T>
  resolve: (value: T) => void
  reject: (error: unknown) => void
} {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((yes, no) => {
    resolve = yes
    reject = no
  })
  return { promise, resolve, reject }
}

const settle = async (): Promise<void> => {
  for (let i = 0; i < 6; i += 1) {
    await new Promise((done) => setTimeout(done, 0))
    await nextTick()
  }
}

const runtime = (): Record<string, unknown> =>
  (window.api as unknown as { runtime: Record<string, unknown> }).runtime

/**
 * One card under a parent that keeps the open state as the screen does: a press on a heading
 * toggles it, and a reveal opens it.
 */
async function card(over: Record<string, unknown> = {}) {
  const versions = await (runtime()['providerVersions'] as () => Promise<Record<string, unknown>>)()
  const open = reactive(
    Object.fromEntries(PROVIDER_PARTS.map((part) => [part, true])) as Record<ProviderPart, boolean>,
  )
  const state = reactive<Record<string, unknown>>({
    limitsRead: true,
    readings: [],
    resources: null,
    resourcesPaused: false,
    resourcesError: null,
    version: versions['claude'],
    ...over,
  })
  const revealed: ProviderPart[] = []
  // ⚑ A list holder of the card's own, so each test's fictional model list is the one read.
  const lists = createModelLists(() => window.api.runtime as never)
  const Parent = defineComponent({
    setup: () => () =>
      h('div', { style: 'width:100%' }, [
        h(ProviderCard as never, {
          provider: 'claude',
          descriptor: providerDescriptor('claude'),
          capabilities: CAPABILITY_FIXTURE,
          limit: null,
          clock: NOW,
          loginMoved: 0,
          lists,
          ...state,
          open: { ...open },
          onToggle: (part: ProviderPart) => (open[part] = !open[part]),
          onReveal: (part: ProviderPart) => {
            revealed.push(part)
            open[part] = true
          },
        }),
      ]),
  })
  const m = mount(Parent, {}, { width: 560, height: 1600 })
  await settle()
  return { m, open, state, revealed }
}

const CY: Readonly<Record<ProviderPart, string>> = {
  version: 'provider-version',
  resources: 'provider-resources',
}

function fold(m: Mounted, part: ProviderPart): void {
  m.q(CY[part]).querySelector<HTMLButtonElement>('h3 button.fold')!.click()
}

/** The sign-in details stay visible inside the connection that owns them, with no fold. */
function connectionPart(m: Mounted): HTMLElement {
  const body = m.q('provider-status')
  const entry = body.closest('[data-cy="provider-connection"]')
  expect(entry).not.toBeNull()
  expect(entry!.querySelector('.facts dd')?.textContent?.trim()).toBe('Subscription')
  expect(visible(body)).toBe(true)
  expect(body.querySelector('h3 button.fold')).toBeNull()
  return body
}

/** Version and what is running are in the Details sheet. */
async function details(m: Mounted): Promise<void> {
  m.q('provider-details').click()
  await settle()
}

/* ------------------------------------------------------------------ the other parts */

describe('connection details stay visible while the Details parts keep their folds', () => {
  /** A sign-in from a stopped one, answered by `result` while its entry stays visible. */
  async function signingIn(result: Record<string, unknown>) {
    providersBridge(true)
    runtime()['checkProviderAuth'] = async () => ({
      state: 'stale',
      reason: 'This fictional login expired.',
    })
    const answer = deferred<unknown>()
    runtime()['signInProvider'] = () => answer.promise
    const made = await card()
    made.m.q('sign-in-start').click()
    await nextTick()
    connectionPart(made.m)
    expect(visible(made.m.q('sign-in-cancel'))).toBe(true)
    expect(visible(made.m.q('sign-in-notice'))).toBe(true)
    answer.resolve(result)
    await settle()
    return made
  }

  it('🔴 a failed sign-in stays visible with its words in the sign-in entry', async () => {
    const { m } = await signingIn({
      success: false,
      state: { state: 'stale', reason: 'No login on this fictional Mac.' },
      detail: 'The fictional sign-in did not complete.',
    })
    connectionPart(m)
    expect(m.q('provider-status').textContent).toContain('The fictional sign-in did not complete.')
    expect(visible(m.q('sign-in-notice'))).toBe(true)
  })

  it('⛔ a completed sign-in stays visible without revealing another part', async () => {
    const { m, revealed } = await signingIn({
      success: true,
      state: { state: 'usable', login: 'account', expiresAt: null },
      detail: null,
      presentation: { message: 'Signed in to Claude.' },
    })
    expect(revealed).toEqual([])
    const entry = connectionPart(m).closest('[data-cy=provider-connection]')!
    expect(entry.querySelector('[data-cy=connection-status]')?.textContent).toBe('Ready')
    expect(m.q('provider-auth-notice').textContent).toBe('Signed in.')
    expect(m.q('provider-auth-notice').nextElementSibling?.textContent).toContain(
      'Signed in to Claude.',
    )
  })

  it('🔴 Running now: a sample that could not be measured opens it', async () => {
    providersBridge()
    const { m, open, state, revealed } = await card()
    await details(m)
    fold(m, 'resources')
    await nextTick()
    state['resourcesError'] = 'The fictional sample failed.'
    await settle()
    expect(revealed).toContain('resources')
    expect(open.resources).toBe(true)
    expect(m.q('provider-resources-says').textContent).toContain('The fictional sample failed.')
  })

  it('🔴 Version: a standing that warns, arriving while folded, opens it', async () => {
    providersBridge()
    const { m, open, state, revealed } = await card()
    await details(m)
    fold(m, 'version')
    await nextTick()
    const version = state['version'] as { program: Record<string, unknown> }
    state['version'] = {
      ...version,
      program: { ...version.program, standing: 'older-than-tested' },
    }
    await settle()
    expect(revealed).toContain('version')
    expect(open.version).toBe(true)
  })
})

/* ------------------------------------------------------------------ Kept rules */

describe('Kept rules: a refusal or a failed read opens it', () => {
  const RULE = {
    claude: [
      {
        file: '/fictional/project/.claude/settings.local.json',
        rules: [
          {
            kept: 'Bash(npm run test:*)',
            rule: { kind: 'tool', tool: 'Bash', content: 'npm run test:*' },
          },
        ],
      },
    ],
    codex: [],
  }

  async function kept(remove: () => Promise<unknown>, reads: Array<() => Promise<unknown>>) {
    providersBridge()
    let read = 0
    runtime()['keptRules'] = () => reads[Math.min(read++, reads.length - 1)]!()
    runtime()['removeKeptRule'] = remove
    const m = mount(KeptRules, { providers: ['claude', 'codex'] }, { width: 900, height: 600 })
    await settle()
    return m
  }

  const press = (m: Mounted): HTMLElement => m.q('kept-rules-fold')

  it('🔴 a removal refused after the fold opens it and shows the refusal', async () => {
    const answer = deferred<unknown>()
    const m = await kept(() => answer.promise, [async () => RULE])
    m.q('kept-rule-remove').click()
    await nextTick()
    press(m).click()
    await nextTick()
    expect(press(m).getAttribute('aria-expanded')).toBe('false')
    answer.resolve({ removed: false, why: 'This fictional rule is no longer in that file.' })
    await settle()
    expect(press(m).getAttribute('aria-expanded')).toBe('true')
    expect(m.q('kept-rules-refused').textContent).toContain('no longer in that file')
  })

  it('🔴 a read that fails while folded opens it', async () => {
    const answer = deferred<unknown>()
    const m = await kept(
      () => answer.promise,
      [async () => RULE, () => Promise.reject(new Error('The fictional read failed.'))],
    )
    m.q('kept-rule-remove').click()
    await nextTick()
    press(m).click()
    await nextTick()
    expect(press(m).getAttribute('aria-expanded')).toBe('false')
    answer.resolve({ removed: true })
    await settle()
    expect(press(m).getAttribute('aria-expanded')).toBe('true')
    expect(m.q('kept-rules-unread').textContent).toContain('The fictional read failed.')
  })

  it('⚑ a removal that lands while folded stays folded', async () => {
    const answer = deferred<unknown>()
    const m = await kept(
      () => answer.promise,
      [async () => RULE, async () => ({ claude: [], codex: [] })],
    )
    m.q('kept-rule-remove').click()
    await nextTick()
    press(m).click()
    await nextTick()
    answer.resolve({ removed: true })
    await settle()
    expect(press(m).getAttribute('aria-expanded')).toBe('false')
  })
})
