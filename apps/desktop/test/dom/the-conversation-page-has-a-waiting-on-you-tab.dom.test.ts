import { afterEach, describe, expect, it } from 'vitest'
import { defineComponent, h, nextTick } from 'vue'
import ConversationMain from '../../src/renderer/src/components/ConversationMain.vue'
import { mount, unmountAll } from './harness'

/**
 * The conversation page's fourth tab, after Conversation, Graph and Files: Waiting on you, with
 * how many cards it holds. It draws what its slot is given only while it is open.
 */

afterEach(unmountAll)

const withCards = (waitingCount?: number) =>
  defineComponent({
    setup: () => () =>
      h(
        ConversationMain,
        { conversation: 'sess_here', forest: null, waitingCount },
        { waiting: () => h('p', { 'data-cy': 'the-cards' }, 'The cards') },
      ),
  })

describe('the Waiting on you tab', () => {
  it('sits last, after the other tabs, and says how many cards wait', async () => {
    const m = mount(withCards(2), {})
    const tabs = [...m.q('main-tabs').querySelectorAll<HTMLElement>('[role="tab"]')]
    expect(tabs.map((tab) => tab.dataset.cy)).toEqual([
      'main-tab-conversation',
      'main-tab-tasks',
      'main-tab-graph',
      'main-tab-files',
      'main-tab-waiting',
    ])
    expect(m.q('main-tab-waiting').textContent?.replace(/\s+/g, ' ').trim()).toBe(
      'Waiting on you (2)',
    )
    expect(m.q('main-tab-waiting-count').textContent).toBe('(2)')
    expect(m.host.querySelector('[data-cy="the-cards"]')).toBeNull()

    m.q('main-tab-waiting').click()
    await nextTick()
    expect(m.q('main-tab-waiting').getAttribute('aria-selected')).toBe('true')
    expect(m.q('conversation-waiting').contains(m.q('the-cards'))).toBe(true)
  })

  it('shows no count when it has not been counted, and none drawn as zero', () => {
    const m = mount(withCards(), {})
    expect(m.host.querySelector('[data-cy="main-tab-waiting-count"]')).toBeNull()
    expect(m.q('main-tab-waiting').textContent?.trim()).toBe('Waiting on you')
    expect(mount(withCards(0), {}).q('main-tab-waiting-count').textContent).toBe('(0)')
  })
})
