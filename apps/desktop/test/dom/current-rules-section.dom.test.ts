import { afterEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, ref } from 'vue'
import { page } from 'vitest/browser'
import CurrentRulesSection from '../../src/renderer/src/components/CurrentRulesSection.vue'
import IconSprite from '../../src/renderer/src/components/IconSprite.vue'
import type { CurrentRules, CurrentRulesResult } from '../../src/shared/conversation-title'
import { createDraftBook, goalDraft } from '../../src/renderer/src/lib/drafts'
import { mount, unmountAll } from './harness'

afterEach(() => unmountAll())

const RULES =
  'Every turn: look at who is working and the pace.\nIf few agents are working, start real work now.'

function shown(first: CurrentRules, save?: (text: string) => Promise<CurrentRulesResult>) {
  const rules = ref(first)
  const wrapper = defineComponent({
    setup: () => () => [h(IconSprite), h(CurrentRulesSection, { rules: rules.value, save })],
  })
  return { ...mount(wrapper, {}, { width: 460, height: 360 }), rules }
}

describe('the current rules on the agent card', () => {
  it('says they go with every turn, their size against the bound, and who set them', async () => {
    const view = shown({ text: RULES, by: 'agent', at: Date.now() - 2 * 3_600_000 })
    await page.screenshot({ element: view.host, path: '__screenshots__/current-goal-label.png' })
    expect(view.q('card-rules').textContent).toContain(
      `Current goal · sent with every turn (${RULES.length}/320)`,
    )
    expect(view.q('card-rules').getAttribute('aria-label')).toBe('Current goal')
    expect(view.q('card-rules-changed').textContent).toBe('Set by the agent · 2h ago')
    // Nothing to press where the window cannot write them.
    expect(view.all('card-rules-edit')).toHaveLength(0)
    expect(view.all('card-rules-delete')).toHaveLength(0)
  })

  it('lets the person edit them, counting the draft, and save one new text', async () => {
    const save = vi.fn(async (): Promise<CurrentRulesResult> => ({ ok: true }))
    const view = shown({ text: RULES, by: 'agent', at: Date.now() }, save)
    await page.screenshot({ element: view.host, path: '__screenshots__/current-rules-shown.png' })
    view.q('card-rules-edit').click()
    await vi.waitFor(() => expect(view.all('card-rules-input')).toHaveLength(1))
    const input = view.q('card-rules-input') as HTMLTextAreaElement
    expect(input.getAttribute('aria-label')).toBe('Current goal')
    expect(input.value).toBe(RULES)
    input.value = 'Keep the pace at two an hour.'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await vi.waitFor(() => expect(view.q('card-rules-size').textContent).toContain('29/320'))
    await page.screenshot({ element: view.host, path: '__screenshots__/current-rules-editing.png' })
    // The panel re-reads on any work in the app: the same rules read again keep the edit open.
    view.rules.value = { ...view.rules.value }
    await nextTick()
    expect(view.all('card-rules-input')).toHaveLength(1)
    view.q('card-rules-save').click()
    await vi.waitFor(() => expect(view.all('card-rules-input')).toHaveLength(0))
    expect(save).toHaveBeenCalledExactlyOnceWith('Keep the pace at two an hour.')
  })

  it('closes an edit in which nothing was typed when the agent writes', async () => {
    const view = shown({ text: RULES, by: 'agent', at: 1 }, async () => ({ ok: true }))
    view.q('card-rules-edit').click()
    await vi.waitFor(() => expect(view.all('card-rules-input')).toHaveLength(1))
    view.rules.value = { text: 'A newer goal.', by: 'agent', at: 2 }
    await vi.waitFor(() => expect(view.q('card-rules-text').textContent).toBe('A newer goal.'))
    expect(view.all('card-rules-input')).toHaveLength(0)
  })

  it.each([
    { typedSince: false, says: 'lets go of the words a save took' },
    { typedSince: true, says: 'keeps the words typed since a save began' },
  ])('$says, though the section was left before it ended', async ({ typedSince }) => {
    const unsaved = goalDraft(createDraftBook(), 'fictional-conversation')
    let saved!: (result: CurrentRulesResult) => void
    const props = {
      rules: { text: RULES, by: 'agent', at: 1 },
      save: () => new Promise<CurrentRulesResult>((done) => (saved = done)),
      unsaved,
    }
    const box = { width: 460, height: 360 }
    const first = mount(CurrentRulesSection, props, box)
    first.q('card-rules-edit').click()
    await vi.waitFor(() => expect(first.all('card-rules-input')).toHaveLength(1))
    const input = first.q('card-rules-input') as HTMLTextAreaElement
    input.value = 'A goal of my own.'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    expect(unsaved.text).toBe('A goal of my own.')
    await nextTick()
    first.q('card-rules-save').click()
    first.unmount()

    const second = mount(CurrentRulesSection, props, box)
    expect((second.q('card-rules-input') as HTMLTextAreaElement).value).toBe('A goal of my own.')
    if (typedSince) {
      const again = second.q('card-rules-input') as HTMLTextAreaElement
      again.value = 'A goal of my own, and more.'
      again.dispatchEvent(new Event('input', { bubbles: true }))
    }
    saved({ ok: true })
    await new Promise((done) => setTimeout(done, 50))
    expect(second.all('card-rules-input')).toHaveLength(typedSince ? 1 : 0)
    expect(unsaved.text).toBe(typedSince ? 'A goal of my own, and more.' : '')
  })

  it('deletes them only once the person confirms, and shows a refusal', async () => {
    const save = vi.fn(async (): Promise<CurrentRulesResult> => ({
      ok: false,
      reason: 'Conversation not found.',
    }))
    const view = shown({ text: RULES, by: 'person', at: Date.now() - 5 * 60_000 }, save)
    expect(view.q('card-rules-changed').textContent).toBe('Set by you · 5m ago')
    view.q('card-rules-delete').click()
    await vi.waitFor(() => expect(view.all('card-rules-delete-confirmation')).toHaveLength(1))
    expect(view.q('card-rules-delete-confirmation').getAttribute('aria-label')).toBe(
      'Delete current goal',
    )
    expect(view.q('card-rules-delete-confirmation').textContent).toContain('Delete this goal?')
    expect(save).not.toHaveBeenCalled()
    await page.screenshot({ element: view.host, path: '__screenshots__/current-rules-delete.png' })
    view.q('card-rules-delete-confirm').click()
    await vi.waitFor(() =>
      expect(view.q('card-rules-refused').textContent?.trim()).toBe('Conversation not found.'),
    )
    expect(save).toHaveBeenCalledExactlyOnceWith('')
  })
})

it('moves the note below the goal at narrow widths and keeps a single counter', async () => {
  const { host, q } = shown({ text: RULES, by: 'agent', at: Date.now() })
  host.style.container = 'agent-card / inline-size'
  host.style.width = '380px'
  const rect = (el: Element) => el.getBoundingClientRect()
  const size = q('card-rules-size')
  const note = q('card-rules').querySelector('.rules-note')!
  const dot = q('card-rules').querySelector('.rules-dot')!
  expect(note.textContent).toBe(' · sent with every turn ')
  expect(rect(dot).width).toBe(0)
  expect(rect(note).height).toBeGreaterThan(0)
  expect(rect(note).top).toBeGreaterThanOrEqual(rect(q('card-rules-text')).bottom)
  expect(rect(size).bottom).toBeLessThan(rect(q('card-rules-text')).top)
  host.style.width = '500px'
  expect(rect(note).bottom).toBeLessThan(rect(q('card-rules-text')).top)
  // A dot before the note and a space after it.
  expect(rect(dot).width).toBeGreaterThan(0)
  expect(rect(note).right).toBeLessThanOrEqual(rect(size).left + 0.5)
  expect(size.textContent).toMatch(/^\(\d+\/320\)$/)
})
