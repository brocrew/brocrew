import { afterEach, describe, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { nextTick } from 'vue'
import ConversationPane from '../../src/renderer/src/components/ConversationPane.vue'
import ConversationTitleEditor from '../../src/renderer/src/components/ConversationTitleEditor.vue'
import TeamForest from '../../src/renderer/src/components/TeamForest.vue'
import { conv, forestDrawn, viewOf } from './forest-fixture'
import { META, mount, paneProps, record, unmountAll, type Mounted } from './harness'

/**
 * With the keyboard alone: one stop for one card of the graph, no stop behind the floating panel,
 * and a renamed conversation leaves the focus on its title.
 */

afterEach(async () => {
  unmountAll()
  await page.viewport(1200, 808)
})

describe('a card on the graph', () => {
  it('is one Tab stop, and no line is one', async () => {
    const m = mount(
      TeamForest,
      { view: viewOf([conv('sess_boss', null), conv(META.sessionId, 'sess_boss')], []) },
      { width: 1100, height: 700 },
    )
    await forestDrawn()
    await forestDrawn()
    expect(m.host.querySelectorAll('.vue-flow__node')).toHaveLength(2)
    expect(m.host.querySelectorAll('.vue-flow__edge')).toHaveLength(1)
    const stops = '.vue-flow__node[tabindex], .vue-flow__edge[tabindex]'
    expect(m.host.querySelectorAll(stops)).toHaveLength(0)
    // Nothing offers to move or delete what can't be.
    expect(m.host.querySelectorAll('.vue-flow__node[aria-describedby]')).toHaveLength(0)
    const cards = m.host.querySelectorAll<HTMLButtonElement>('[data-cy="forest-open"]')
    cards[0]!.focus()
    expect(document.activeElement).toBe(cards[0])
  })
})

describe('the panel floating over the conversation', () => {
  const tabs = (m: Mounted): HTMLElement => m.q('main-tab-conversation')

  async function paneAt(width: number): Promise<Mounted> {
    await page.viewport(width, 808)
    // An idle conversation, so that its message box takes the caret.
    const idle = record([{ type: 'status', state: 'idle' } as never])
    const m = mount(ConversationPane, paneProps({ drawerOpen: true, record: idle }), {
      width,
      height: 700,
    })
    await nextTick()
    await nextTick()
    return m
  }

  it('keeps the focus out of what it covers', async () => {
    const m = await paneAt(800)
    expect(m.q('session-drawer').dataset.fit).toBe('overlay')
    tabs(m).focus()
    expect(document.activeElement).not.toBe(tabs(m))
  })

  it('leaves the caret where it was, and takes it back once it has gone', async () => {
    const m = await paneAt(1200)
    const box = m.q('prompt-input')
    box.focus()
    expect(document.activeElement).toBe(box)
    m.host.style.width = '800px'
    await expect.poll(() => m.q('session-drawer').dataset.fit).toBe('overlay')
    await nextTick()
    expect(document.activeElement).toBe(box)
    // Another app takes the window: a `focusout` with no target, the caret still in the box.
    box.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
    expect(box.closest('[inert]')).toBeNull()
    box.blur()
    box.focus()
    expect(document.activeElement).not.toBe(box)
  })

  it('leaves the conversation beside it in reach', async () => {
    const m = await paneAt(1200)
    expect(m.q('session-drawer').dataset.fit).toBe('docked')
    tabs(m).focus()
    expect(document.activeElement).toBe(tabs(m))
  })
})

describe('a renamed conversation', () => {
  async function renaming(): Promise<Mounted> {
    const rename = vi.fn(async () => ({ ok: true }) as never)
    const m = mount(ConversationTitleEditor, {
      session: { sessionId: META.sessionId, cwd: META.cwd },
      title: 'Bakery website',
      task: null,
      taskTitle: null,
      identity: null,
      rename,
    })
    m.q('conversation-title-rename').click()
    await nextTick()
    await nextTick()
    expect(document.activeElement).toBe(m.q('conversation-title-input'))
    return m
  }

  it.each(['{Escape}', '{Enter}'])('gives the focus back to its title after %s', async (key) => {
    const m = await renaming()
    await userEvent.keyboard(key)
    await expect.poll(() => document.activeElement).toBe(m.q('conversation-title-rename'))
  })

  it('leaves the focus where a press elsewhere put it', async () => {
    const m = await renaming()
    const elsewhere = document.body.appendChild(document.createElement('button'))
    elsewhere.focus()
    await nextTick()
    await nextTick()
    expect(m.all('conversation-title-input')).toHaveLength(0)
    expect(document.activeElement).toBe(elsewhere)
    elsewhere.remove()
  })
})
