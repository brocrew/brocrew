import {
  disposeRuntimeScreenFixture,
  installRuntimeScreenFixture,
  sessions,
} from './runtime-screen-fixture'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { userEvent } from 'vitest/browser'
import type { PersonDocument } from '../../src/shared/person-documents'
import type { ResourceReading, RuntimeBridge } from '../../src/shared/runtime-ipc'
import { mount, visible } from './harness'
import { aDocument, aListed } from './person-documents.fixture'
import { railFacts } from '../../src/renderer/src/composables/useWhoCalledWhom'

const { default: RuntimeScreen } =
  await import('../../src/renderer/src/components/RuntimeScreen.vue')

beforeEach(installRuntimeScreenFixture)
afterEach(disposeRuntimeScreenFixture)

const PROGRESS: ResourceReading = {
  ok: true,
  resourceId: 'doc_progress',
  form: 'markdown',
  name: 'progress.md',
  path: '/fictional/bakery/progress.md',
  text: '# Website progress',
  bytes: 18,
}

async function screen(
  documents: PersonDocument[],
  read: RuntimeBridge['readResource'] = async () => PROGRESS,
) {
  window.api.runtime.documents = vi.fn<RuntimeBridge['documents']>(async () => documents)
  window.api.runtime.readResource = vi.fn<RuntimeBridge['readResource']>(read)
  await sessions.attachOpen()
  const m = mount(RuntimeScreen, {}, { width: 1200, height: 800 })
  await expect.poll(() => m.all('rail-files').length).toBe(1)
  /** The places of the menu that are marked as open. */
  const marked = () =>
    [...m.host.querySelectorAll('[data-cy="side-rail"] .rail-item.active')].map((one) =>
      one.getAttribute('data-cy'),
    )
  return { m, marked }
}

it('the keyboard opens the list of all shown files from the menu, with no conversation open', async () => {
  const { m, marked } = await screen([aDocument({ id: 'doc_progress' })])
  const files = m.q('rail-files')
  expect(files.textContent?.trim()).toBe('Files')
  expect(files.previousElementSibling).toBe(m.q('rail-sessions'))
  expect(files.nextElementSibling).toBe(m.q('rail-team'))

  m.q('rail-sessions').focus()
  await userEvent.keyboard('{Tab}')
  expect(document.activeElement).toBe(files)
  await userEvent.keyboard('{Enter}')
  await expect.poll(() => m.all('document-row').length).toBe(1)
  expect(marked()).toEqual(['rail-files'])
  expect(m.q('documents-heading').textContent).toBe('From all conversations')
  expect(m.all('documents-list')).toHaveLength(1)
  // It stands on the same ground as the other pages, under its own title.
  const page = m.q('files-page')
  expect(page.querySelector('h1')?.textContent).toBe('Files')
  expect(page.classList).toContain('bb-conversation-ground')
  expect(page.dataset.chatTheme).toBe('light')
})

it('filters shown files by a conversation listed in the window', async () => {
  const { m } = await screen([
    aDocument({ id: 'doc_progress' }),
    aDocument({ id: 'doc_elsewhere', conversations: ['sess_elsewhere'] }),
  ])
  m.q('rail-files').click()
  await expect.poll(() => m.all('document-row').length).toBe(2)
  const rail = railFacts()
  rail.update({ listedConversations: [aListed('sess_1', 'W1', 'Bakery website')] })
  try {
    m.q('documents-heading').click()
    await expect.poll(() => m.all('documents-from-one').length).toBe(1)
    expect(m.q('documents-from-one').dataset.conversation).toBe('sess_1')
    m.q('documents-from-one').click()
    await expect.poll(() => m.q('documents-heading').textContent).toContain('Bakery website')
    expect(m.all('document-row')).toHaveLength(1)
  } finally {
    rail.clear()
  }
})

it('says in its row why a file could not be opened, and that nothing matches under the title', async () => {
  const { m } = await screen([aDocument({ id: 'doc_progress' })], async () => ({
    ok: false,
    reason: 'gone',
  }))
  m.q('rail-files').click()
  await expect.poll(() => m.all('document-row').length).toBe(1)
  m.q('document-row').click()
  await expect
    .poll(() => m.q('document-row').textContent, { timeout: 3000 })
    .toContain('File not found. Ask the agent.')
  expect(m.all('canonical-document-viewer')).toHaveLength(0)

  await userEvent.fill(m.q('documents-search'), 'nothing like it')
  await expect.poll(() => m.all('documents-no-match').length).toBe(1)
  const none = m.q('documents-no-match')
  const starts = none.getBoundingClientRect().left + parseFloat(getComputedStyle(none).paddingLeft)
  expect(starts).toBeCloseTo(m.q('files-page').querySelector('h1')!.getBoundingClientRect().left, 0)
})

it('closing a file, and Back from another page, lead back to the list', async () => {
  const { m, marked } = await screen([aDocument({ id: 'doc_progress' })])
  m.q('rail-files').click()
  await expect.poll(() => m.all('document-row').length).toBe(1)

  m.q('document-row').click()
  await vi.waitFor(() => expect(visible(m.q('canonical-document-viewer'))).toBe(true))
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
  await vi.waitFor(() => expect(m.all('canonical-document-viewer')).toHaveLength(0))
  expect(marked()).toEqual(['rail-files'])
  expect(visible(m.q('documents-list'))).toBe(true)

  m.q('rail-team').click()
  await expect.poll(marked).toEqual(['rail-team'])
  m.q('nav-back').click()
  await expect.poll(marked).toEqual(['rail-files'])
  expect(visible(m.q('documents-list'))).toBe(true)
})

it('keeps the list’s own sentence where nothing was shown yet', async () => {
  const { m } = await screen([])
  m.q('rail-files').click()
  await expect.poll(() => m.all('documents-empty').length).toBe(1)
  expect(m.q('documents-empty').textContent).toContain('No files for you in this workspace yet.')
})

it('reads the list again each time the page is opened', async () => {
  const { m, marked } = await screen([aDocument({ id: 'doc_progress' })])
  m.q('rail-files').click()
  await expect.poll(() => m.all('document-row').length).toBe(1)
  m.q('rail-team').click()
  await expect.poll(marked).toEqual(['rail-team'])
  const reads = vi.mocked(window.api.runtime.documents).mock.calls.length
  m.q('rail-files').click()
  await expect
    .poll(() => vi.mocked(window.api.runtime.documents).mock.calls.length)
    .toBeGreaterThan(reads)
})

it('a file still being read does not open once the person has left the list', async () => {
  let answer!: (reading: ResourceReading) => void
  const { m, marked } = await screen(
    [aDocument({ id: 'doc_progress' })],
    () => new Promise<ResourceReading>((resolve) => (answer = resolve)),
  )
  m.q('rail-files').click()
  await expect.poll(() => m.all('document-row').length).toBe(1)
  m.q('document-row').click()
  await expect.poll(() => vi.mocked(window.api.runtime.readResource).mock.calls.length).toBe(1)
  m.q('rail-team').click()
  await expect.poll(marked).toEqual(['rail-team'])

  answer(PROGRESS)
  await new Promise((done) => setTimeout(done, 50))
  expect(document.querySelector('[data-cy="canonical-document-viewer"]')).toBeNull()
})
