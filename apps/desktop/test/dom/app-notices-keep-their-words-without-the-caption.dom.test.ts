import { afterEach, describe, expect, it } from 'vitest'
import { nextTick, reactive } from 'vue'
import AppMessageEntry from '../../src/renderer/src/components/AppMessageEntry.vue'
import { APP_NOTICES } from '../../src/shared/app-notice'
import { expandAgentCards, mount, unmountAll } from './harness'

afterEach(unmountAll)

const text = 'A person answered the question.\nYou asked: Which menu?\nanswer: The bakery menu.'
const item = (notice: string) => ({
  kind: 'appNotice',
  id: 'notice_1',
  notice,
  text,
  at: 1_800_000,
})

describe('App notices keep their words without the explanatory caption', () => {
  it.each([...APP_NOTICES, 'unknown-historical-notice'])(
    '%s: no caption, the line names the app, and the message is retained once opened',
    async (notice) => {
      const m = mount(AppMessageEntry, { item: item(notice) })
      await expandAgentCards(m)
      expect(m.all('app-notice-why')).toHaveLength(0)
      expect(m.host.textContent).not.toContain('This app put these words')
      expect(m.q('app-notice-message').textContent?.trim()).toBe(text)
      // The card's line names the app and what it reports; the opened words do not say it again.
      expect(m.host.querySelector('.exchange-heading')!.textContent).toBe(
        `This app · ${
          notice === 'a-plugin-message'
            ? 'Message from a plugin'
            : notice === 'a-scheduled-reminder'
              ? 'Scheduled reminder'
              : 'reporting what happened'
        }`,
      )
      expect(m.host.querySelector('[data-cy="exchange-body"] .msg-avatar')).toBeNull()
      // What the model got is one press away, closed by default, and outside the message's words.
      expect(m.all('model-got-switch')).toHaveLength(1)
      expect(m.all('what-the-model-got')).toHaveLength(0)
      expect(m.q('app-notice-message').contains(m.q('model-got-switch'))).toBe(false)
    },
  )

  it('does not restore a caption when the notice kind changes on the same entry', async () => {
    const one = reactive(item('an-answer-to-a-question'))
    const m = mount(AppMessageEntry, { item: one })
    await expandAgentCards(m)
    one.notice = 'a-piece-taken-back'
    await nextTick()
    expect(m.all('app-notice-why')).toHaveLength(0)
    expect(m.q('app-notice-message').textContent?.trim()).toBe(text)
  })
})
