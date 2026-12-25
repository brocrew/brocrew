import { afterEach, describe, expect, it } from 'vitest'
import { createSSRApp, h } from 'vue'
import { renderToString } from 'vue/server-renderer'
import ClosingShade from '../src/renderer/src/components/ClosingShade.vue'
import { watchClosing } from '../src/renderer/src/App.vue'
import type { AfterTheUpdate } from '../src/shared/updates'

/**
 * 🔴 **What a person sees between ⌘Q and the app being gone** (271 §2, from `270` finding 1).
 *
 * `270` pressed ⌘Q on a fresh, idle instance and reported *"a dead-looking black app"*: the window
 * blanked, the process and its port stayed alive for 60.489 s, and nothing anywhere said the app
 * was closing. ⛔ **The window was told nothing because there was nothing to tell it with** — no
 * channel, no listener, no state. This file covers the renderer half of the answer.
 *
 * ⚠️ **What is HERE and what is in `test/dom/closing-shade.dom.test.ts`.** This file is SSR: it can
 * read markup and drive the subscription, and it has no layout, no cascade and no hit-testing. The
 * one claim that matters most — *the shade actually swallows a click aimed at the app behind it* —
 * is a compositing question, so it lives in the browser project. Both halves exist because either
 * one alone passes over the other's defect (083's whole argument).
 */

const render = (updating: AfterTheUpdate | false = false): Promise<string> =>
  renderToString(createSSRApp({ render: () => h(ClosingShade, { updating }) }))

/** A `window.api` with only the piece under test on it. Restored by `afterEach`. */
function bridge(onClosing?: unknown) {
  const state = { fired: [] as ((toUpdate: AfterTheUpdate | false) => void)[], offs: 0 }
  const api =
    onClosing === undefined
      ? {
          onClosing: (listener: (toUpdate: AfterTheUpdate | false) => void) => {
            state.fired.push(listener)
            return () => {
              state.offs += 1
            }
          },
        }
      : (onClosing as Record<string, unknown>)
  ;(globalThis as unknown as { window?: unknown }).window = { api }
  return state
}

afterEach(() => {
  delete (globalThis as unknown as { window?: unknown }).window
})

describe('the closing shade', () => {
  it('says the app is closing, and says what is being waited for', async () => {
    const html = await render()
    // The two halves of 270's complaint answered in two sentences: *that* something is happening,
    // and *what*. "Closing" alone is what a spinner says; a person who has just pressed ⌘Q on an
    // app with agents in it wants to know whether their transcripts are safe.
    expect(html).toContain('BroCrew is closing')
    expect(html).toContain('Stopping your agents and finishing their transcripts.')
  })

  it('says the app is updating and comes back by itself, when it closes for an update', async () => {
    const html = await render('it-opens-by-itself')
    expect(html).toContain('BroCrew is updating')
    expect(html).toContain('It closes and opens again by itself. This can take a minute or two.')
    expect(html).not.toContain('BroCrew is closing')
  })

  it('does not say it opens by itself where an installer shows', async () => {
    const html = await render('an-installer-shows')
    expect(html).toContain('BroCrew is updating')
    expect(html).toContain(
      'It closes and an installer opens. Allow it, then press Run BroCrew on its last page.',
    )
    expect(html).not.toContain('by itself')
  })

  it('offers no way to dismiss it, because a quit that has begun cannot be cancelled', async () => {
    const html = await render()
    // ⛔ `before-quit` has already been deferred and the four ordered steps are already running by
    // the time this is on screen, so a Cancel would be a control that cannot act (106/118) — and a
    // convincing one, which is worse.
    expect(html).not.toContain('<button')
    // The pairing: the negative above is only worth anything if something DID render.
    expect(html).toContain('data-cy="closing-shade"')
  })

  it('announces itself assertively, because the app is going away', async () => {
    const html = await render()
    expect(html).toContain('role="status"')
    expect(html).toContain('aria-live="assertive"')
  })
})

/**
 * ⚑ **The subscription, exported from `App.vue` so it can be driven without a window** (271 §2).
 * `App.vue`'s `setup` is a `ref` and two lifecycle hooks around this function; the hooks are Vue's
 * and the interesting behaviour is all here.
 */
describe('subscribing to the announcement', () => {
  it('sets the flag when main says the app is closing', () => {
    const state = bridge()
    let closing = false
    let toUpdate: AfterTheUpdate | false = false
    watchClosing((update) => {
      closing = true
      toUpdate = update
    })

    expect(closing, 'the flag was set before anything was announced').toBe(false)
    expect(state.fired).toHaveLength(1)
    state.fired[0]!('an-installer-shows')
    expect(closing).toBe(true)
    expect(toUpdate).toBe('an-installer-shows')
  })

  it('unsubscribes when the app unmounts', () => {
    const state = bridge()
    const stop = watchClosing(() => {})
    expect(state.offs).toBe(0)
    stop()
    expect(state.offs).toBe(1)
  })
})
