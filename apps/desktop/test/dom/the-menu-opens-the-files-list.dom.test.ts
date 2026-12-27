import {
  disposeRuntimeScreenFixture,
  installRuntimeScreenFixture,
  sessions,
} from './runtime-screen-fixture'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { userEvent } from 'vitest/browser'
import type { PersonDocument } from '../../src/shared/person-documents'
import type { RuntimeBridge } from '../../src/shared/runtime-ipc'
import { mount, visible } from './harness'
import { aDocument } from './person-documents.fixture'

const { default: RuntimeScreen } =
  await import('../../src/renderer/src/components/RuntimeScreen.vue')

beforeEach(installRuntimeScreenFixture)
afterEach(disposeRuntimeScreenFixture)

async function screen(documents: PersonDocument[]) {
  window.api.runtime.documents = vi.fn<RuntimeBridge['documents']>(async () => documents)
  window.api.runtime.readResource = vi.fn<RuntimeBridge['readResource']>(async (resourceId) => ({
    ok: true,
    resourceId,
    form: 'markdown',
    name: 'progress.md',
    path: '/fictional/bakery/progress.md',
    text: '# Website progress',
    bytes: 18,
  }))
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
