import { afterEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, Fragment, h, onMounted } from 'vue'
import ConversationStarButton from '../../src/renderer/src/components/ConversationStarButton.vue'
import IconSprite from '../../src/renderer/src/components/IconSprite.vue'
import SessionHeader from '../../src/renderer/src/components/SessionHeader.vue'
import { provideConversationStars } from '../../src/renderer/src/composables/useConversationStars'
import { META, mount, unmountAll, type Mounted } from './harness'

/**
 * The star on the conversation page is the list's own star, over the same stars. Starring in
 * either place shows in both.
 */

afterEach(unmountAll)

function page(
  over: Record<string, unknown> = {},
  starred = false,
): { m: Mounted; setStarred: ReturnType<typeof vi.fn> } {
  let held = starred
  let refresh: () => Promise<void> = async () => {}
  const setStarred = vi.fn(async (input: { starred: boolean }) => {
    held = input.starred
    await refresh()
  })
  const client = {
    listStarredConversations: async () =>
      held ? [{ id: META.sessionId, recordId: META.sessionId } as never] : [],
    setStarredConversation: setStarred,
  }
  const Page = defineComponent({
    inheritAttrs: false,
    setup(_, { attrs }) {
      const stars = provideConversationStars(client)
      refresh = stars.refresh
      onMounted(stars.refresh)
      // The list's star, drawn beside the page's, over the one set of stars.
      return () =>
        h(Fragment, [
          h(IconSprite),
          h(SessionHeader, {
            session: META,
            status: 'idle',
            facets: { doing: 'idle' as const, being: 'live' as const },
            ...attrs,
          }),
          h('div', { 'data-cy': 'the-list' }, [
            h(ConversationStarButton, { target: META.sessionId, name: 'checkout' }),
          ]),
        ])
    },
  })
  return { m: mount(Page, over), setStarred }
}

const inHeader = (m: Mounted): HTMLElement =>
  m.q('session-header').querySelector<HTMLElement>('[data-cy="conversation-star"]')!
const inList = (m: Mounted): HTMLElement =>
  m.q('the-list').querySelector<HTMLElement>('[data-cy="conversation-star"]')!

describe('the star on the conversation page', () => {
  it('is the list’s star, and starring it shows in the list', async () => {
    const { m, setStarred } = page()
    await expect.poll(() => inHeader(m)?.getAttribute('aria-pressed')).toBe('false')
    // Scoped-style ids differ by the parent that draws it; everything the person sees is the same.
    expect(inHeader(m).className).toBe(inList(m).className)
    expect(inHeader(m).getAttribute('aria-label')).toBe(inList(m).getAttribute('aria-label'))
    expect(inHeader(m).getAttribute('title')).toBe(inList(m).getAttribute('title'))
    expect(inHeader(m).innerHTML).toBe(inList(m).innerHTML)

    inHeader(m).click()
    expect(setStarred).toHaveBeenCalledWith({ target: { recordId: META.sessionId }, starred: true })
    await expect.poll(() => inList(m).getAttribute('aria-pressed')).toBe('true')
    expect(inHeader(m).getAttribute('aria-pressed')).toBe('true')
  })

  it('shows a star the list already holds, and starring in the list shows on the page', async () => {
    const { m, setStarred } = page({}, true)
    await expect.poll(() => inHeader(m)?.getAttribute('aria-pressed')).toBe('true')
    expect(inList(m).getAttribute('aria-pressed')).toBe('true')

    inList(m).click()
    expect(setStarred).toHaveBeenCalledWith({
      target: { recordId: META.sessionId },
      starred: false,
    })
    await expect.poll(() => inHeader(m).getAttribute('aria-pressed')).toBe('false')
  })

  it('is drawn only where the page has its desktop acts', async () => {
    const { m } = page({ desktopActions: false })
    await expect.poll(() => inList(m)?.getAttribute('aria-pressed')).toBe('false')
    expect(m.q('session-header').querySelector('[data-cy="conversation-star"]')).toBeNull()
  })
})
