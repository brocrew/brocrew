import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { nextTick, type ComponentInternalInstance } from 'vue'
import DiskFileRow from '../../src/renderer/src/components/DiskFileRow.vue'
import type { TranscriptEvent } from '../../src/shared/conversation-events'
import type { RuntimeBridge } from '../../src/shared/runtime-ipc'
import { META, mount } from './harness'
import {
  disposeRuntimeScreenFixture,
  installRuntimeScreenFixture,
  runtime,
  sessions,
} from './runtime-screen-fixture'
import { givenAnswer } from './what-this-agent-was-given.fixture'

const { default: RuntimeScreen } =
  await import('../../src/renderer/src/components/RuntimeScreen.vue')

beforeEach(installRuntimeScreenFixture)
afterEach(disposeRuntimeScreenFixture)

const sessionId = 'instructions-session'
const path = '/work/bakery/AGENTS.md'
const composed = 'Keep the launch record intact.'
const diskText = 'The file now has different text.'
const fileName = 'AGENTS.md'
const configFiles = [
  { name: fileName, path, exists: true, note: '' },
  { name: 'settings.json', path: '/work/bakery/settings.json', exists: false, note: '' },
]
function expectDiskFileRow(button: Element): void {
  const owner = (button as { __vueParentComponent?: ComponentInternalInstance })
    .__vueParentComponent
  expect(owner?.type).toBe(DiskFileRow)
}
const events: TranscriptEvent[] = [
  { type: 'memory_loaded', index: '/work/profile/memory/MEMORY.md', beside: 1 },
  { type: 'user_turn', text: 'Show the instructions for this conversation.' },
  {
    type: 'memory_note',
    notes: [{ path: '/work/profile/memory/note.md', bytes: 4, text: 'Note' }],
  },
]

it.each(['told-index', 'memory-loaded-open-store', 'memory-note-open-store'])(
  'opens the shared instructions reader through %s',
  async (entry) => {
    const readDisk = async () => ({
      ok: true as const,
      name: fileName,
      path,
      text: diskText,
      bytes: diskText.length,
      truncated: false,
    })
    const read = vi.fn<RuntimeBridge['readInstructionSource']>(readDisk)
    const readConfig = vi.fn<RuntimeBridge['readConfigFile']>(readDisk)
    const reveal = vi.fn<RuntimeBridge['revealPath']>(async () => ({ ok: true, path }))
    Object.assign(window.api.runtime, {
      whatThisAgentWasGiven: async () => givenAnswer({ sessionId }),
      readInstructionSource: read,
      readConfigFile: readConfig,
      revealPath: reveal,
    })
    runtime.attachOpen.mockResolvedValueOnce([
      {
        ...META,
        sessionId,
        config: { ...META.config, files: configFiles },
        instructions: {
          ...META.instructions,
          composed,
          provider: [{ path, scope: 'project' }],
        },
        handover: 'attached',
        history: {
          entries: events.map((event, ordinal) => ({ ordinal, at: ordinal + 1, event })),
          from: 0,
          hasOlder: false,
          turnAligned: true,
        },
      },
    ])
    expect(await sessions.attachOpen()).toEqual([sessionId])
    const view = mount(RuntimeScreen, {}, { width: 1200, height: 900 })
    await expect.poll(() => view.all('reading-surface').length).toBe(1)
    const transcript = view.q('reading-surface')

    if (entry === 'told-index') {
      if (!view.all('session-drawer').length) view.q('toggle-session-panel').click()
      await nextTick()
      view.q('drawer-tab-info').click()
    } else {
      view.q(entry).click()
    }
    await nextTick()
    if (entry === 'told-index') {
      const open = view.q(`info-open-config-${fileName}`)
      expectDiskFileRow(open)
      const row = view.q(`config-file-${fileName}`)
      const filePath = [...row.querySelectorAll('span')].find((item) => item.textContent === path)!
      const missing = view.q('config-file-settings.json')
      const left = (element: Element) => element.getBoundingClientRect().left
      expect(missing.textContent).toContain('settings.json — not present')
      expect(filePath.getBoundingClientRect().width).toBeGreaterThan(0)
      expect(left(filePath)).toBeCloseTo(left(missing), 0)
      const refresh = view.q('refresh-config').getBoundingClientRect()
      const details = view.q('info-why-config').getBoundingClientRect()
      expect(refresh.right).toBeLessThanOrEqual(details.left)
      expect(refresh.bottom).toBeLessThanOrEqual(filePath.getBoundingClientRect().top)
      expect(details.bottom).toBeLessThanOrEqual(filePath.getBoundingClientRect().top)
      expect(open.getBoundingClientRect().top).toBeGreaterThan(filePath.getBoundingClientRect().top)
      open.click()
      await expect.poll(() => readConfig.mock.calls.length).toBe(1)
      expect(readConfig).toHaveBeenCalledWith({ sessionId, name: fileName })
      const paper = await vi.waitFor(() => view.q(`info-read-config-${fileName}`))
      expect(paper.textContent).toContain('may differ from launch')
      expect(paper.textContent).toContain(diskText)
      view.q(`info-reveal-config-${fileName}`).click()
      await expect.poll(() => reveal.mock.calls.length).toBe(1)
      expect(reveal).toHaveBeenCalledWith({
        sessionId,
        target: { of: 'config-file', name: fileName },
      })
      reveal.mockClear()
    }
    const door = view.q('told-index')
    door.focus()
    door.click()
    await expect.poll(() => view.all('input-popup').length).toBe(1)
    await expect.poll(() => view.all('input-provider-about').length).toBe(1)
    expect(view.all('agent-sheet')).toHaveLength(0)
    expect(view.q('reading-surface')).toBe(transcript)
    expect(view.q('overlay-host').contains(view.q('input-popup'))).toBe(true)
    // The reader sits in the shared dialog frame, whose header holds its title and Close.
    const frame = view.q('input-popup')
    expect(frame.matches('section.list-dialog')).toBe(true)
    expect(
      frame.querySelector('.list-head > .list-head-title > h2#input-popup-title'),
    ).not.toBeNull()
    expect(frame.querySelector('.list-head-actions > [data-cy="close-overlay"]')).not.toBeNull()

    const reported = view.q('input-reported-files') as HTMLDetailsElement
    expect(reported.open).toBe(false)
    expect((view.q('input-provider-about') as HTMLDetailsElement).open).toBe(false)
    reported.open = true
    const instructionOpen = view.q('provider-open')
    expectDiskFileRow(instructionOpen)
    instructionOpen.click()
    await expect.poll(() => view.all('provider-read').length).toBe(1)
    expect(read).toHaveBeenCalledWith({ sessionId, index: 0 })
    expect(view.q('provider-read').textContent).toContain('Read from disk now.')
    expect(view.q('provider-read').textContent).toContain(diskText)
    view.q('provider-reveal').click()
    await expect.poll(() => reveal.mock.calls.length).toBe(1)
    expect(reveal).toHaveBeenCalledWith({
      sessionId,
      target: { of: 'instruction-source', index: 0 },
    })

    view.q('input-tab-1').click()
    await nextTick()
    expect(view.q('told-composition').textContent).toContain(composed)

    document.activeElement?.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    )
    await expect.poll(() => view.all('input-popup').length).toBe(0)
    expect(document.activeElement).toBe(door)
  },
)
