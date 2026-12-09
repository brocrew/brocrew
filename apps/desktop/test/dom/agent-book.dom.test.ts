import { afterEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, ref } from 'vue'
import { page } from 'vitest/browser'
import ProfileSheet from '../../src/renderer/src/components/CapabilitiesSheet.vue'
import AgentBookButton from '../../src/renderer/src/components/AgentBookButton.vue'
import IconSprite from '../../src/renderer/src/components/IconSprite.vue'
import { mount, windowCleanup } from './harness'
import { throughTheClient } from './through-the-client'
import { aBridgeOfAnEmptyProfile, aStoreOfQuill } from './profile-sheet-fakes.fixture'

afterEach(windowCleanup())
function parts(initialUnread = false) {
  let unread = initialUnread
  let notify: ((change: { what: 'agents' }) => void) | undefined
  const stop = vi.fn()
  const bridge = aBridgeOfAnEmptyProfile({
    agentRulesUnread: async () => ({ unread, seenThrough: unread ? 1 : 2, newestDirectVersion: 2 }),
    onChanged: (listener: typeof notify) => {
      notify = listener
      return stop
    },
  })
  const store = aStoreOfQuill()
  return {
    bridge,
    store,
    stop,
    seen() {
      unread = false
      notify?.({ what: 'agents' })
    },
  }
}
describe('the shared agent book', () => {
  it('keeps the conversation-rules pointer below Standing rules without adding an action', async () => {
    await page.viewport(1200, 1100)
    const fixture = parts()
    const view = mount(throughTheClient(ProfileSheet, fixture.bridge), {
      runsOn: null,
      section: 'rules',
      profileSlug: 'quill',
      store: fixture.store,
    })
    await vi.waitFor(() =>
      expect(view.host.querySelector('[data-cy="own-instructions-text"]')).not.toBeNull(),
    )
    const editor = view.q('own-instructions')
    const rules = editor.closest<HTMLElement>('[role="tabpanel"]')!
    const pointer = Array.from(rules.querySelectorAll('p')).find(
      (paragraph) => paragraph.textContent?.trim() === 'Open a conversation to see its rules.',
    )
    expect(pointer, 'the profile book lost its conversation-rules pointer').toBeDefined()
    if (pointer === undefined) return
    expect(pointer.getBoundingClientRect().height).toBeGreaterThan(0)
    expect(editor.contains(pointer)).toBe(false)
    expect(editor.compareDocumentPosition(pointer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(pointer.querySelector('a, button, [role="button"], [tabindex]')).toBeNull()
    expect(pointer.hasAttribute('tabindex')).toBe(false)
    view.q('profile-tab-memory').click()
    await vi.waitFor(() => expect(pointer.getClientRects()).toHaveLength(0))
    view.q('profile-tab-rules').click()
    await vi.waitFor(() => expect(pointer.getBoundingClientRect().height).toBeGreaterThan(0))
  })
  it('keeps an unsaved rules draft while moving between independently loaded sections', async () => {
    await page.viewport(1200, 1100)
    const fixture = parts()
    const Sheet = throughTheClient(ProfileSheet, fixture.bridge)
    const wrapper = defineComponent({
      setup: () => () => [
        h(IconSprite),
        h(Sheet, {
          runsOn: null,
          section: 'rules',
          profileSlug: 'quill',
          store: fixture.store,
        }),
      ],
    })
    const view = mount(wrapper, {}, { width: 1000, height: 1000 })
    await vi.waitFor(() =>
      expect(view.host.querySelector('[data-cy="own-instructions-text"]')).not.toBeNull(),
    )
    const input = view.q('own-instructions-text') as HTMLTextAreaElement
    input.value = 'Keep this unsaved draft'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    view.q('profile-tab-memory').click()
    await vi.waitFor(() =>
      expect(view.q('profile-tab-memory').getAttribute('aria-selected')).toBe('true'),
    )
    expect(view.host.querySelector('[data-cy="memory-book"]')).not.toBeNull()
    view.q('profile-tab-rules').click()
    await vi.waitFor(() =>
      expect(view.q('profile-tab-rules').getAttribute('aria-selected')).toBe('true'),
    )
    expect((view.q('own-instructions-text') as HTMLTextAreaElement).value).toBe(
      'Keep this unsaved draft',
    )
    await page.screenshot({ element: view.host, path: '__screenshots__/agent-book-preview.png' })
  })
  it('shows persisted unread status and refreshes it after an acknowledgement announcement', async () => {
    const fixture = parts(true)
    const opened: string[] = []
    const view = mount(throughTheClient(AgentBookButton, fixture.bridge), {
      profileSlug: 'quill',
      onOpen: (profile: string) => opened.push(profile),
    })
    await vi.waitFor(() =>
      expect(view.host.querySelector('[data-cy="agent-book-unread"]')).not.toBeNull(),
    )
    view.q('agent-book-button').click()
    expect(opened).toEqual(['quill'])
    fixture.seen()
    await vi.waitFor(() =>
      expect(view.host.querySelector('[data-cy="agent-book-unread"]')).toBeNull(),
    )
    view.unmount()
    expect(fixture.stop).toHaveBeenCalledOnce()
  })
  it('ignores an old profile’s delayed unread reply', async () => {
    let resolve!: (value: {
      unread: boolean
      seenThrough: number
      newestDirectVersion: number
    }) => void
    const profile = ref('quill')
    const bridge = {
      agentRulesUnread: async (input: { profileId: string }) =>
        input.profileId === 'quill'
          ? new Promise((done) => {
              resolve = done
            })
          : { unread: false, seenThrough: 0, newestDirectVersion: 0 },
      agentOwnNotesUnread: async () => ({ unread: false, seenThrough: 0, newestAgentVersion: 0 }),
      onChanged: () => () => {},
    }
    const Button = throughTheClient(AgentBookButton, bridge)
    const wrapper = defineComponent({
      setup: () => () => h(Button, { profileSlug: profile.value }),
    })
    const view = mount(wrapper, {})
    await vi.waitFor(() => expect(resolve).toBeTypeOf('function'))
    profile.value = 'other'
    await vi.waitFor(() =>
      expect(view.q('agent-book-button').getAttribute('aria-label')).toBe('Open agent knowledge'),
    )
    resolve({ unread: true, seenThrough: 1, newestDirectVersion: 2 })
    await new Promise((done) => setTimeout(done, 30))
    expect(view.host.querySelector('[data-cy="agent-book-unread"]')).toBeNull()
  })
  it('uses keyboard tab navigation without destroying another section’s state', async () => {
    const fixture = parts()
    const view = mount(throughTheClient(ProfileSheet, fixture.bridge), {
      runsOn: null,
      section: 'rules',
      profileSlug: 'quill',
      store: fixture.store,
    })
    const tab = view.q('profile-tab-rules')
    tab.focus()
    tab.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
    await vi.waitFor(() =>
      expect(view.q('profile-tab-methods').getAttribute('aria-selected')).toBe('true'),
    )
    expect(document.activeElement).toBe(view.q('profile-tab-methods'))
    for (const [key, destination] of [
      ['Home', 'settings'],
      ['ArrowLeft', 'skills'],
      ['ArrowRight', 'settings'],
      ['End', 'skills'],
    ]) {
      const on = view.host.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')!
      const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
      on.dispatchEvent(event)
      await vi.waitFor(() =>
        expect(view.q(`profile-tab-${destination}`).getAttribute('aria-selected')).toBe('true'),
      )
      expect(event.defaultPrevented).toBe(true)
      expect(document.activeElement).toBe(view.q(`profile-tab-${destination}`))
    }
    for (const key of ['ArrowUp', 'ArrowDown', 'Enter']) {
      const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
      view.q('profile-tab-skills').dispatchEvent(event)
      expect(event.defaultPrevented).toBe(false)
      expect(view.q('profile-tab-skills').getAttribute('aria-selected')).toBe('true')
    }
  })
})
