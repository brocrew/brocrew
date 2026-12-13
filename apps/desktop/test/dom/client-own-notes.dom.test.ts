import { afterEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, provide, ref, shallowRef } from 'vue'
import OwnNotes from '../../src/renderer/src/components/OwnNotes.vue'
import { CLIENT_PROVIDERS } from '../../src/renderer/src/client-provider/injection'
import { desktopClient } from '../lib/desktop-client'
import type { ClientSessionApi } from '../../src/shared/client-session-api'
import type { OwnNotesReading, OwnNotesVersion } from '../../src/shared/own-notes'
import type { RuntimeBridge } from '../../src/shared/runtime-ipc'
import { mount, unmountAll, type Mounted } from './harness'
import { openChange } from './notes-history-open.fixture'
import { pagesReading } from '../lib/own-notes-reading'

afterEach(() => {
  unmountAll()
  vi.unstubAllGlobals()
})

function version(n: number, text: string): OwnNotesVersion {
  return {
    version: n,
    text,
    by: { who: 'a-person' },
    author: null,
    reason: 'Keep the agreed wording.',
    restoredFromVersion: null,
    writtenAt: 1700000000000 + n,
  }
}

function notes(text = 'Injected notes.', initialVersion = 2) {
  let current = version(initialVersion, text)
  let changed: Parameters<RuntimeBridge['onChanged']>[0] | undefined
  const stop = vi.fn()
  const transport = {
    agentOwnNotes: vi.fn(async function (
      this: unknown,
      { profileId }: { profileId: string },
    ): Promise<OwnNotesReading> {
      expect(this).toBe(transport)
      return pagesReading(profileId, [current])
    }),
    saveOwnNotes: vi.fn(async function (
      this: unknown,
      input: Parameters<RuntimeBridge['saveOwnNotes']>[0],
    ) {
      expect(this).toBe(transport)
      current = version(3, input.text === null ? '' : `## ${input.title}\n${input.text}`)
      return pagesReading(input.profileId, [current])
    }),
    undoOwnNotes: vi.fn(async function (
      this: unknown,
      { profileId }: Parameters<RuntimeBridge['undoOwnNotes']>[0],
    ) {
      expect(this).toBe(transport)
      current = version(4, text)
      return pagesReading(profileId, [current])
    }),
    markOwnNotesSeen: vi.fn(async function (this: unknown) {
      expect(this).toBe(transport)
      return true
    }),
    onChanged: vi.fn(function (this: unknown, listener: Parameters<RuntimeBridge['onChanged']>[0]) {
      expect(this).toBe(transport)
      changed = listener
      return stop
    }),
  }
  return {
    transport,
    stop,
    publish() {
      changed?.({ what: 'agents' })
    },
  }
}

function screen(
  sessions: () => ClientSessionApi | undefined,
  props: () => { profileSlug: string; active: boolean },
) {
  const client = desktopClient(
    (): never => {
      throw new Error('Unexpected provider operation')
    },
    () => undefined,
    () => undefined,
    sessions,
  )
  const raw = vi.fn(() => {
    throw new Error('Unexpected raw window operation')
  })
  vi.stubGlobal('api', { runtime: new Proxy({}, { get: raw }) })
  const view = mount(
    defineComponent({
      setup() {
        provide(CLIENT_PROVIDERS, client)
        return () => h(OwnNotes, props())
      },
    }),
    {},
  )
  return { view, raw }
}

async function edit(element: HTMLElement, value: string) {
  ;(element as HTMLTextAreaElement).value = value
  element.dispatchEvent(new Event('input', { bubbles: true }))
  await nextTick()
}

/** Press the one note open and then its Edit. */
async function startEdit(view: Mounted) {
  await vi.waitFor(() => expect(view.host.querySelector('[data-cy="own-note"]')).not.toBeNull())
  view.q('own-note').querySelector<HTMLElement>('[data-cy="entry-open"]')!.click()
  await nextTick()
  view.q('own-notes-edit').click()
  await nextTick()
}

describe('OwnNotes selected client', () => {
  it('uses the ancestor receiver for reads, saves, undo and visible acknowledgements', async () => {
    const f = notes()
    const { view, raw } = screen(
      () => f.transport as unknown as ClientSessionApi,
      () => ({
        profileSlug: 'quill',
        active: true,
      }),
    )
    await vi.waitFor(() =>
      expect(f.transport.markOwnNotesSeen).toHaveBeenCalledWith({
        profileId: 'quill',
        throughVersion: 2,
      }),
    )
    await startEdit(view)
    expect((view.q('own-notes-text') as HTMLTextAreaElement).value).toBe('Injected notes.')
    await edit(view.q('own-notes-text'), '  Exact replacement.\n')
    view.q('own-notes-save').click()
    await vi.waitFor(() =>
      expect(f.transport.saveOwnNotes).toHaveBeenCalledExactlyOnceWith({
        profileId: 'quill',
        expectedVersion: 2,
        noteId: 'note-1',
        title: 'Notes',
        text: '  Exact replacement.\n',
        why: 'Edited “Notes”',
      }),
    )
    await vi.waitFor(() =>
      expect(f.transport.markOwnNotesSeen).toHaveBeenCalledWith({
        profileId: 'quill',
        throughVersion: 3,
      }),
    )
    await openChange(view, 3)
    view.q('own-notes-undo').click()
    await vi.waitFor(() =>
      expect(f.transport.undoOwnNotes).toHaveBeenCalledExactlyOnceWith({
        profileId: 'quill',
        expectedVersion: 3,
      }),
    )
    await vi.waitFor(() =>
      expect(f.transport.markOwnNotesSeen).toHaveBeenCalledWith({
        profileId: 'quill',
        throughVersion: 4,
      }),
    )
    expect(raw).not.toHaveBeenCalled()
    unmountAll()
    expect(f.stop).toHaveBeenCalledTimes(1)
  })

  it('follows the client’s sessions and subscribes only to the ones selected at mount', async () => {
    const first = notes('First session.')
    const second = notes('Second session.')
    const third = notes('Third session.')
    const current = shallowRef(first)
    const active = ref(true)
    const { view, raw } = screen(
      () => current.value.transport as unknown as ClientSessionApi,
      () => ({ profileSlug: 'quill', active: active.value }),
    )
    const shows = async (text: string) => {
      active.value = false
      await nextTick()
      active.value = true
      await vi.waitFor(() => expect(view.q('own-notes').textContent).toContain(text))
    }
    await vi.waitFor(() => expect(first.transport.agentOwnNotes).toHaveBeenCalledTimes(1))
    current.value = second
    await shows('Second session.')
    expect(second.transport.onChanged).not.toHaveBeenCalled()
    current.value = third
    await shows('Third session.')
    expect(third.transport.onChanged).not.toHaveBeenCalled()
    expect(first.transport.onChanged).toHaveBeenCalledTimes(1)
    expect(raw).not.toHaveBeenCalled()
    unmountAll()
    expect(first.stop).toHaveBeenCalledTimes(1)
    expect(second.stop).not.toHaveBeenCalled()
    expect(third.stop).not.toHaveBeenCalled()
  })

  it('retains a draft and refreshes through the injected receiver after a rejected save', async () => {
    const f = notes()
    f.transport.saveOwnNotes.mockRejectedValue(new Error('Fictional interrupted write'))
    const { view, raw } = screen(
      () => f.transport as unknown as ClientSessionApi,
      () => ({ profileSlug: 'quill', active: true }),
    )
    await startEdit(view)
    await edit(view.q('own-notes-text'), 'Keep my unfinished draft.')
    view.q('own-notes-save').click()
    await vi.waitFor(() =>
      expect(view.q('own-notes').textContent).toContain("Couldn't save. Try again."),
    )
    expect((view.q('own-notes-text') as HTMLTextAreaElement).value).toBe(
      'Keep my unfinished draft.',
    )
    expect(f.transport.agentOwnNotes).toHaveBeenCalledTimes(2)
    expect(raw).not.toHaveBeenCalled()
  })

  it('ignores a late injected read after the profile changes', async () => {
    const f = notes()
    let finish!: (reading: OwnNotesReading) => void
    f.transport.agentOwnNotes.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve
        }),
    )
    const profile = ref('quill')
    const { view } = screen(
      () => f.transport as unknown as ClientSessionApi,
      () => ({ profileSlug: profile.value, active: true }),
    )
    profile.value = 'wren'
    await vi.waitFor(() =>
      expect(f.transport.agentOwnNotes).toHaveBeenCalledWith({ profileId: 'wren' }),
    )
    await vi.waitFor(() => expect(view.host.querySelector('[data-cy="own-note"]')).not.toBeNull())
    finish(pagesReading('quill', [version(9, 'Stale old profile.')]))
    await nextTick()
    expect(view.q('own-notes').textContent).toContain('Injected notes.')
    expect(view.q('own-notes').textContent).not.toContain('Stale old profile.')
    expect(f.transport.markOwnNotesSeen.mock.calls).not.toContainEqual([
      { profileId: 'quill', throughVersion: 9 },
    ])
  })

  it('uses the current selected sessions on refresh while keeping a dirty draft unread', async () => {
    const first = notes('Original notes.')
    const second = notes('A later capability reading.', 3)
    const selected = shallowRef(first.transport)
    const { view, raw } = screen(
      () => selected.value as unknown as ClientSessionApi,
      () => ({ profileSlug: 'quill', active: true }),
    )
    await vi.waitFor(() => expect(first.transport.markOwnNotesSeen).toHaveBeenCalled())
    await startEdit(view)
    await edit(view.q('own-notes-text'), 'Unfinished local draft.')
    selected.value = second.transport
    first.publish()
    await vi.waitFor(() => expect(second.transport.agentOwnNotes).toHaveBeenCalledTimes(1))
    expect((view.q('own-notes-text') as HTMLTextAreaElement).value).toBe('Unfinished local draft.')
    expect(second.transport.onChanged).not.toHaveBeenCalled()
    expect(second.transport.markOwnNotesSeen).not.toHaveBeenCalled()
    expect(raw).not.toHaveBeenCalled()
  })

  it('retains the undo failure words and refreshes after a rejected injected undo', async () => {
    const f = notes()
    f.transport.undoOwnNotes.mockRejectedValue(new Error('Fictional undo failure'))
    const { view } = screen(
      () => f.transport as unknown as ClientSessionApi,
      () => ({ profileSlug: 'quill', active: true }),
    )
    await vi.waitFor(() => expect(view.host.querySelector('[data-cy="own-note"]')).not.toBeNull())
    await openChange(view, 2)
    view.q('own-notes-undo').click()
    await vi.waitFor(() =>
      expect(view.q('own-notes').textContent).toContain("Couldn't undo. Try again."),
    )
    expect(f.transport.agentOwnNotes).toHaveBeenCalledTimes(2)
    expect(view.q('own-notes').textContent).toContain('Injected notes.')
  })

  it('keeps an absent capability unreadable without using the raw bridge', async () => {
    const { view, raw } = screen(
      () => undefined,
      () => ({ profileSlug: 'quill', active: true }),
    )
    await vi.waitFor(() =>
      expect(view.q('own-notes-unreadable').textContent).toContain("Couldn't load notes."),
    )
    expect(view.q('own-notes').textContent).toContain('Try again')
    expect(view.host.querySelector('[data-cy="own-notes-empty"]')).toBeNull()
    expect(raw).not.toHaveBeenCalled()
  })
})
