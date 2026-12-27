import { foldStorage } from './fold-storage-fixture'
import { describe, expect, it, vi } from 'vitest'
import { userEvent } from 'vitest/browser'
import { nextTick } from 'vue'
import CardSection from '../../src/renderer/src/components/CardSection.vue'
import SessionDrawer from '../../src/renderer/src/components/SessionDrawer.vue'
import { DRAWER_W_MIN } from '../../src/renderer/src/lib/drawer'
import { META, drawerProps, mount, visible, type Mounted } from './harness'
import { aDocument, withDocuments } from './person-documents.fixture'

/**
 * The agent card's Current task, Files and Running now sections fold: a chevron where the section's icon was,
 * the heading a button that says whether the content is shown, the All tasks action
 * beside it and separate. Folding hides the content alone. Each section remembers its fold on this
 * computer. Sections without a fold keep their icon.
 */

const storage = foldStorage()

function card(): Mounted {
  const { Host } = withDocuments(
    SessionDrawer,
    () => drawerProps({ fromPane: { canOpenDocument: true } }),
    async () => [aDocument({ id: 'doc_results', conversations: [META.sessionId] })],
  )
  return mount(Host, {}, { width: DRAWER_W_MIN, height: 900 })
}

const foldOf = (section: HTMLElement): HTMLButtonElement | null =>
  section.querySelector<HTMLButtonElement>('.head > button[aria-expanded]')

const FOLDING_SECTIONS = ['card-task', 'card-files', 'panel-agents']

describe('Current task, Files and Running now use the shared fold', () => {
  it('a chevron and heading button on folding sections, and none on a section that does not fold', async () => {
    const m = card()
    await vi.waitFor(() => m.q('card-files'))
    for (const cy of FOLDING_SECTIONS) {
      const section = (cy === 'card-files' ? files : m).q(cy)
      const fold = foldOf(section)
      expect(fold, `${cy} has no fold`).not.toBeNull()
      expect(fold!.querySelector('use')!.getAttribute('href')).toBe('#i-chevron')
      // Jobs is closed while it holds nothing, which this card does not.
      expect(fold!.getAttribute('aria-expanded')).toBe(cy === 'panel-agents' ? 'false' : 'true')
      // The button names the content it shows, and that content is this section's.
      const body = CSS.escape(fold!.getAttribute('aria-controls')!)
      expect(section.querySelector(`#${body}`)).not.toBeNull()
    }
    // ⛔ The control: a section given no fold keeps its icon and has no button.
    const plain = mount(
      CardSection,
      { icon: '#i-image', count: 2 },
      { width: DRAWER_W_MIN, height: 120 },
    )
    plain.host.querySelector('section')!.dataset['cy'] = 'plain'
    await nextTick()
    const section = plain.q('plain')
    expect(foldOf(section)).toBeNull()
    expect(section.querySelector('.head use')!.getAttribute('href')).toBe('#i-image')
    // …and in the card, every other section is the same.
    const others = [...m.host.querySelectorAll<HTMLElement>('.card-section')].filter(
      (one) => !FOLDING_SECTIONS.includes(one.dataset['cy'] ?? ''),
    )
    for (const one of others) expect(foldOf(one)).toBeNull()
  })

  it('🔴 folding hides the content alone: the heading, and its count stay', async () => {
    const m = card()
    await vi.waitFor(() => m.q('card-files'))
    const files = m.q('card-files')
    const fold = foldOf(files)!
    const headHeight = files.querySelector('.head')!.getBoundingClientRect().height
    expect(m.all('document-row').filter(visible)).toHaveLength(1)

    fold.click()
    await nextTick()
    expect(fold.getAttribute('aria-expanded')).toBe('false')
    expect(m.all('document-row').filter(visible)).toHaveLength(0)
    expect(visible(files.querySelector('.title')!)).toBe(true)
    expect(files.querySelector('.count')!.textContent).toBe('(1)')
    // ⚑ The heading keeps its height, folded or not.
    expect(files.querySelector('.head')!.getBoundingClientRect().height).toBeCloseTo(headHeight, 1)
    // ⛔ The control: the other section did not fold with it.
    const agent = card()
    expect(foldOf(agent.q('card-task'))!.getAttribute('aria-expanded')).toBe('true')
    expect(visible(agent.q('card-task').querySelector<HTMLElement>('.body > *')!)).toBe(true)
  })

  it('🔴 the keyboard folds it: Tab to the heading, Enter folds, Space unfolds', async () => {
    const m = card()
    await vi.waitFor(() => m.q('card-files'))
    const fold = foldOf(m.q('card-task'))!
    fold.focus()
    expect(document.activeElement).toBe(fold)
    await userEvent.keyboard('{Enter}')
    await nextTick()
    expect(fold.getAttribute('aria-expanded')).toBe('false')
    await userEvent.keyboard(' ')
    await nextTick()
    expect(fold.getAttribute('aria-expanded')).toBe('true')
  })

  it('🔴 each fold is remembered across a remount, one key per section', async () => {
    const first = card()
    await vi.waitFor(() => first.q('card-files'))
    foldOf(first.q('card-files'))!.click()
    await nextTick()
    first.unmount()

    const again = card()
    await vi.waitFor(() => again.q('card-files'))
    expect(foldOf(again.q('card-files'))!.getAttribute('aria-expanded')).toBe('false')
    // ⛔ The control: the section left open is still open, so the key is the section's own.
    expect(foldOf(card().q('card-task'))!.getAttribute('aria-expanded')).toBe('true')
    expect(storage().getItem('brobot2.cardFilesFolded')).toBe('true')
    expect(storage().getItem('brobot2.cardTaskFolded')).toBeNull()
  })

  it('⚑ a folding section’s heading is as tall as one that does not fold', async () => {
    const m = card()
    await vi.waitFor(() => m.q('card-files'))
    const plain = mount(
      CardSection,
      { icon: '#i-file', count: 1 },
      { width: DRAWER_W_MIN, height: 120 },
    )
    await nextTick()
    const folding = m.q('card-files').querySelector('.head')!.getBoundingClientRect().height
    const fixed = plain.host.querySelector('.head')!.getBoundingClientRect().height
    expect(folding).toBeCloseTo(fixed, 1)
  })
})
