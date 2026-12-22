import { afterEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, ref } from 'vue'
import { page } from 'vitest/browser'
import IconSprite from '../../src/renderer/src/components/IconSprite.vue'
import ProfileSheet from '../../src/renderer/src/components/CapabilitiesSheet.vue'
import AgentBookButton from '../../src/renderer/src/components/AgentBookButton.vue'
import type { RuntimeBridge } from '../../src/shared/runtime-ipc'
import type { OwnNotesReading, OwnNotesVersion } from '../../src/shared/own-notes'
import { mount, windowCleanup, type Mounted } from './harness'
import { openChange } from './notes-history-open.fixture'
import { pagesReading } from '../lib/own-notes-reading'
import { throughTheClient } from './through-the-client'
import { aBridgeOfAnEmptyProfile, aStoreOfQuill } from './profile-sheet-fakes.fixture'

afterEach(windowCleanup())

const RULES = { runsOn: null, section: 'rules' } as const

/** The page that holds one note. */
const pageOf = (text: string) => `## Scope\n${text}`

function agentVersion(version = 2, text = 'Keep the agreed scope.'): OwnNotesVersion {
  return {
    version,
    text: pageOf(text),
    by: { who: 'an-agent', agent: 'writer-session' },
    author: { profile: 'quill', name: 'Quill' },
    reason: 'The person asked me to retain this convention.',
    restoredFromVersion: null,
    writtenAt: 1700000000000 + version,
  }
}

const openBook = (f: ReturnType<typeof fixture>) =>
  mount(throughTheClient(ProfileSheet, f.bridge), {
    ...RULES,
    profileSlug: 'quill',
    store: f.store,
  })

function fixture() {
  let versions: OwnNotesVersion[] = [agentVersion()]
  const changes = new Set<(change: { what: 'agents' }) => void>()
  const agentOwnNotes = vi.fn(async ({ profileId }: { profileId: string }) =>
    pagesReading(profileId, versions),
  )
  const markOwnNotesSeen = vi.fn(async () => true)
  const markAgentRulesSeen = vi.fn(async () => true)
  const saveOwnNotes = vi.fn<RuntimeBridge['saveOwnNotes']>().mockResolvedValue(null)
  const undoOwnNotes = vi.fn<RuntimeBridge['undoOwnNotes']>().mockResolvedValue(null)
  const bridge = aBridgeOfAnEmptyProfile({
    agentOwnNotes,
    markOwnNotesSeen,
    saveOwnNotes,
    undoOwnNotes,
    markAgentRulesSeen,
    agentOwnNotesUnread: async () => ({
      unread: true,
      seenThrough: 0,
      newestAgentVersion: versions[0]?.version ?? 0,
    }),
    onChanged: (listener: (change: { what: 'agents' }) => void) => {
      changes.add(listener)
      return () => changes.delete(listener)
    },
  })
  const store = aStoreOfQuill()
  return {
    bridge,
    store,
    agentOwnNotes,
    markOwnNotesSeen,
    markAgentRulesSeen,
    saveOwnNotes,
    undoOwnNotes,
    publish(next: OwnNotesVersion[]) {
      versions = next
      for (const listener of changes) listener({ what: 'agents' })
    },
  }
}

/** Open the notes tab, press the one note open and then its Edit. */
async function startEdit(view: Mounted) {
  view.q('profile-tab-notes').click()
  await vi.waitFor(() => expect(view.host.querySelector('[data-cy="own-note"]')).not.toBeNull())
  view.q('own-note').querySelector<HTMLElement>('[data-cy="entry-open"]')!.click()
  await nextTick()
  view.q('own-notes-edit').click()
  await vi.waitFor(() =>
    expect(view.host.querySelector('[data-cy="own-notes-text"]')).not.toBeNull(),
  )
}

async function input(element: HTMLElement, value: string) {
  ;(element as HTMLTextAreaElement).value = value
  element.dispatchEvent(new Event('input', { bubbles: true }))
  await nextTick()
}

describe('Own notes in the agent book', () => {
  it('reads and acknowledges notes only when their tab is visible, independently of rules', async () => {
    const f = fixture()
    const view = openBook(f)
    expect(
      view.host.querySelector('[data-cy="profile-tab-notes"]'),
      'the book needs an Own notes tab',
    ).not.toBeNull()
    expect(f.agentOwnNotes).not.toHaveBeenCalled()
    expect(f.markOwnNotesSeen).not.toHaveBeenCalled()
    view.q('profile-tab-notes').click()
    await vi.waitFor(() => expect(view.host.querySelector('[data-cy="own-note"]')).not.toBeNull())
    await vi.waitFor(() =>
      expect(f.markOwnNotesSeen).toHaveBeenCalledWith({ profileId: 'quill', throughVersion: 2 }),
    )
    expect(view.q('own-notes').textContent).toContain('Keep the agreed scope.')
    expect(view.q('own-notes').textContent).toContain('Quill')
    view.q('own-notes-history').click()
    await vi.waitFor(() =>
      expect(view.q('own-notes').textContent).toContain(
        'The person asked me to retain this convention.',
      ),
    )
    expect(f.markAgentRulesSeen).not.toHaveBeenCalled()
    view.q('profile-tab-memory').click()
    f.markOwnNotesSeen.mockClear()
    f.publish([agentVersion(3, 'New hidden notes.')])
    await new Promise((done) => setTimeout(done, 30))
    expect(f.markOwnNotesSeen).not.toHaveBeenCalled()
  })

  it('preserves an unsaved draft across tab changes and sends its exact baseline and its automatic reason', async () => {
    const f = fixture()
    const view = openBook(f)
    expect(view.host.querySelector('[data-cy="profile-tab-notes"]')).not.toBeNull()
    await startEdit(view)
    await input(view.q('own-notes-text'), '  Keep this exact new wish.\n')
    view.q('profile-tab-memory').click()
    await nextTick()
    view.q('profile-tab-notes').click()
    await nextTick()
    expect((view.q('own-notes-text') as HTMLTextAreaElement).value).toBe(
      '  Keep this exact new wish.\n',
    )
    view.q('own-notes-save').click()
    await vi.waitFor(() =>
      expect(f.saveOwnNotes).toHaveBeenCalledWith({
        profileId: 'quill',
        expectedVersion: 2,
        noteId: 'note-1',
        title: 'Scope',
        text: '  Keep this exact new wish.\n',
        why: 'Edited “Scope”',
      }),
    )
    expect(f.undoOwnNotes).not.toHaveBeenCalled()
  })

  it('keeps a dirty old draft and leaves a newer agent version unread', async () => {
    const f = fixture()
    const view = openBook(f)
    expect(view.host.querySelector('[data-cy="profile-tab-notes"]')).not.toBeNull()
    view.q('profile-tab-notes').click()
    await vi.waitFor(() => expect(f.markOwnNotesSeen).toHaveBeenCalled())
    await startEdit(view)
    await input(view.q('own-notes-text'), 'My unfinished edit.')
    f.markOwnNotesSeen.mockClear()
    f.publish([agentVersion(3, 'Arrived elsewhere.'), agentVersion()])
    await new Promise((done) => setTimeout(done, 30))
    expect((view.q('own-notes-text') as HTMLTextAreaElement).value).toBe('My unfinished edit.')
    expect(f.markOwnNotesSeen.mock.calls).not.toContainEqual([
      { profileId: 'quill', throughVersion: 3 },
    ])
  })

  it('marks a newer agent version seen once the editor is closed', async () => {
    const f = fixture()
    const view = openBook(f)
    view.q('profile-tab-notes').click()
    await vi.waitFor(() =>
      expect(f.markOwnNotesSeen).toHaveBeenCalledWith({ profileId: 'quill', throughVersion: 2 }),
    )
    await startEdit(view)
    f.markOwnNotesSeen.mockClear()
    f.publish([agentVersion(3, 'Arrived elsewhere.'), agentVersion()])
    await vi.waitFor(() => expect(view.q('own-notes').textContent).toContain('Arrived'))
    expect(f.markOwnNotesSeen).not.toHaveBeenCalled()
    view.q('own-notes-cancel').click()
    await vi.waitFor(() =>
      expect(f.markOwnNotesSeen).toHaveBeenCalledWith({ profileId: 'quill', throughVersion: 3 }),
    )
  })

  it('counts code points, accepts 4000 emoji, and refuses an over-limit save in the window', async () => {
    const f = fixture()
    const view = openBook(f)
    await startEdit(view)
    // The limit is the whole page's, so the note's heading line counts too.
    const room = 4000 - pageOf('').length
    await input(view.q('own-notes-text'), '😀'.repeat(room))
    expect(view.q('own-notes').textContent).toContain('4,000 / 4,000')
    expect((view.q('own-notes-save') as HTMLButtonElement).disabled).toBe(false)
    await input(view.q('own-notes-text'), '😀'.repeat(room + 1))
    expect((view.q('own-notes-save') as HTMLButtonElement).disabled).toBe(true)
    expect(f.saveOwnNotes).not.toHaveBeenCalled()
  })

  it('asks Undo against the visible latest version without sending a replacement or actor', async () => {
    const f = fixture()
    const view = openBook(f)
    expect(view.host.querySelector('[data-cy="profile-tab-notes"]')).not.toBeNull()
    view.q('profile-tab-notes').click()
    await vi.waitFor(() => expect(view.host.querySelector('[data-cy="own-note"]')).not.toBeNull())
    await openChange(view, 2)
    view.q('own-notes-undo').click()
    await vi.waitFor(() =>
      expect(f.undoOwnNotes).toHaveBeenCalledWith({ profileId: 'quill', expectedVersion: 2 }),
    )
    expect(f.saveOwnNotes).not.toHaveBeenCalled()
  })

  it('asks before it removes a note, and Cancel leaves the note alone', async () => {
    const f = fixture()
    const view = openBook(f)
    view.q('profile-tab-notes').click()
    await vi.waitFor(() => expect(view.host.querySelector('[data-cy="own-note"]')).not.toBeNull())
    view.q('own-note').querySelector<HTMLElement>('[data-cy="entry-open"]')!.click()
    await nextTick()
    view.q('own-notes-remove').click()
    await nextTick()
    expect(view.q('own-note').textContent).toContain('Remove this note?')
    view.q('own-notes-remove-cancel').click()
    await nextTick()
    expect(view.all('own-notes-remove-confirm')).toHaveLength(0)
    expect(f.saveOwnNotes).not.toHaveBeenCalled()

    view.q('own-notes-remove').click()
    await nextTick()
    view.q('own-notes-remove-confirm').click()
    await vi.waitFor(() =>
      expect(f.saveOwnNotes).toHaveBeenCalledWith(
        expect.objectContaining({ profileId: 'quill', expectedVersion: 2 }),
      ),
    )
  })

  it('shows notes unread even when standing rules have no unread changes', async () => {
    const f = fixture()
    const view = mount(throughTheClient(AgentBookButton, f.bridge), { profileSlug: 'quill' })
    await vi.waitFor(() =>
      expect(view.host.querySelector('[data-cy="agent-book-unread"]')).not.toBeNull(),
    )
    expect(f.markOwnNotesSeen).not.toHaveBeenCalled()
    expect(f.markAgentRulesSeen).not.toHaveBeenCalled()
  })

  it('shows a successful person edit as You and keeps the earlier agent attribution and reasons', async () => {
    await page.viewport(1200, 1100)
    const f = fixture()
    const edited: OwnNotesVersion = {
      ...agentVersion(3, 'The corrected standing wish.'),
      by: { who: 'a-person' },
      author: null,
      reason: 'Edited “Scope”',
    }
    f.saveOwnNotes.mockImplementation(async () => {
      f.publish([edited, agentVersion()])
      return pagesReading('quill', [edited, agentVersion()])
    })
    const Sheet = throughTheClient(ProfileSheet, f.bridge)
    const view = mount(
      defineComponent({
        setup: () => () => [
          h(IconSprite),
          h(Sheet, {
            ...RULES,
            profileSlug: 'quill',
            store: f.store,
          }),
        ],
      }),
      {},
      { width: 1000, height: 1100 },
    )
    expect(view.host.querySelector('[data-cy="profile-tab-notes"]')).not.toBeNull()
    await startEdit(view)
    await input(view.q('own-notes-text'), 'The corrected standing wish.')
    view.q('own-notes-save').click()
    await vi.waitFor(() =>
      expect(view.host.querySelector('[data-cy="own-notes-history"]')).not.toBeNull(),
    )
    await openChange(view, 3)
    const latest = view.q('own-notes-version-3')
    expect(latest.textContent).toContain('You')
    expect(latest.textContent).toContain(edited.reason)
    expect(latest.textContent).toContain('The corrected standing wish.')
    expect(latest.textContent).not.toContain('Quill')
    // One change is open at a time.
    view.q('own-notes-version-2').querySelector<HTMLElement>('[data-cy="entry-open"]')!.click()
    await nextTick()
    expect(view.q('own-notes-version-2').textContent).toContain('Quill')
    expect(view.q('own-notes-version-2').textContent).toContain(agentVersion().reason)
    expect(f.markAgentRulesSeen).not.toHaveBeenCalled()
    await document.fonts.ready
    await page.screenshot({
      element: view.q('capabilities-sheet'),
      path: '__screenshots__/agent-own-notes-preview.png',
    })
  })

  it('leaves notes unread when reading fails and does not present that failure as an empty page', async () => {
    const f = fixture()
    f.agentOwnNotes.mockRejectedValue(new Error('Fictional interrupted reading.'))
    const view = openBook(f)
    expect(view.host.querySelector('[data-cy="profile-tab-notes"]')).not.toBeNull()
    view.q('profile-tab-notes').click()
    await vi.waitFor(() =>
      expect(view.host.querySelector('[data-cy="own-notes-unreadable"]')).not.toBeNull(),
    )
    expect(view.q('own-notes-unreadable').textContent).toContain("Couldn't load notes.")
    expect(view.q('own-notes').textContent).toContain('Try again')
    expect(view.host.querySelector('[data-cy="own-notes-empty"]')).toBeNull()
    expect(f.markOwnNotesSeen).not.toHaveBeenCalled()
    expect(f.saveOwnNotes).not.toHaveBeenCalled()
  })

  it('ignores an old profile read, including an A to B to A response race', async () => {
    const f = fixture()
    const pending: ((value: OwnNotesReading) => void)[] = []
    f.agentOwnNotes.mockImplementation(() => new Promise((resolve) => pending.push(resolve)))
    const profile = ref('quill')
    const Sheet = throughTheClient(ProfileSheet, f.bridge)
    const wrapper = defineComponent({
      setup: () => () => h(Sheet, { ...RULES, profileSlug: profile.value, store: f.store }),
    })
    const view = mount(wrapper, {})
    const open = () => {
      expect(view.host.querySelector('[data-cy="profile-tab-notes"]')).not.toBeNull()
      view.q('profile-tab-notes').click()
    }
    open()
    await vi.waitFor(() => expect(pending).toHaveLength(1))
    profile.value = 'wren'
    await vi.waitFor(() =>
      expect(view.q('profile-tab-rules').getAttribute('aria-selected')).toBe('true'),
    )
    open()
    await vi.waitFor(() => expect(pending).toHaveLength(2))
    profile.value = 'quill'
    await vi.waitFor(() =>
      expect(view.q('profile-tab-rules').getAttribute('aria-selected')).toBe('true'),
    )
    open()
    await vi.waitFor(() => expect(pending).toHaveLength(3))
    pending[2]!(pagesReading('quill', [agentVersion(3, 'Current reply.')]))
    await vi.waitFor(() => expect(view.q('own-notes').textContent).toContain('Current reply.'))
    pending[0]!(pagesReading('quill', [agentVersion(2, 'Old same-profile reply.')]))
    pending[1]!(pagesReading('wren', [agentVersion(4, 'Other profile reply.')]))
    await new Promise((done) => setTimeout(done, 30))
    expect(view.q('own-notes').textContent).toContain('Current reply.')
    expect(view.q('own-notes').textContent).not.toContain('Old same-profile reply.')
    expect(view.q('own-notes').textContent).not.toContain('Other profile reply.')
    expect(f.markOwnNotesSeen.mock.calls).not.toContainEqual([
      { profileId: 'quill', throughVersion: 2 },
    ])
  })

  it('keeps a draft typed while a clean refresh was already waiting', async () => {
    const f = fixture()
    const view = openBook(f)
    view.q('profile-tab-notes').click()
    await vi.waitFor(() => expect(f.markOwnNotesSeen).toHaveBeenCalled())
    let finish!: (value: OwnNotesReading) => void
    f.agentOwnNotes.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve
        }),
    )
    f.markOwnNotesSeen.mockClear()
    f.publish([agentVersion(3, 'An update read before this draft.')])
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'))
    await startEdit(view)
    await input(view.q('own-notes-text'), 'My newly typed draft.')
    await input(view.q('own-notes-title'), 'Scope, renamed')
    finish(pagesReading('quill', [agentVersion(3, 'An update read before this draft.')]))
    await new Promise((done) => setTimeout(done, 30))
    expect((view.q('own-notes-text') as HTMLTextAreaElement).value).toBe('My newly typed draft.')
    expect((view.q('own-notes-title') as HTMLInputElement).value).toBe('Scope, renamed')
    expect(f.markOwnNotesSeen.mock.calls).not.toContainEqual([
      { profileId: 'quill', throughVersion: 3 },
    ])
  })

  it('does not let an older pending refresh rewind a successful person save', async () => {
    const f = fixture()
    const view = openBook(f)
    view.q('profile-tab-notes').click()
    await vi.waitFor(() => expect(f.markOwnNotesSeen).toHaveBeenCalled())
    let finish!: (value: OwnNotesReading) => void
    f.agentOwnNotes.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve
        }),
    )
    f.publish([agentVersion()])
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'))
    const person: OwnNotesVersion = {
      ...agentVersion(3, 'Saved by the person.'),
      by: { who: 'a-person' },
      author: null,
      reason: 'Edited “Scope”',
    }
    f.saveOwnNotes.mockResolvedValue(pagesReading('quill', [person, agentVersion()]))
    await startEdit(view)
    await input(view.q('own-notes-text'), 'Saved by the person.')
    view.q('own-notes-save').click()
    await vi.waitFor(() =>
      expect(view.q('own-notes').textContent).toContain('Saved by the person.'),
    )
    finish(pagesReading('quill', [agentVersion()]))
    await new Promise((done) => setTimeout(done, 30))
    expect(view.q('own-notes').textContent).toContain('Saved by the person.')
    view.q('own-notes-history').click()
    await vi.waitFor(() =>
      expect(view.host.querySelector('[data-cy="own-notes-version-3"]')).not.toBeNull(),
    )
  })

  it('shows a known unread notes change even while the rules reading has not answered', async () => {
    const f = fixture()
    f.bridge.agentRulesUnread = () => new Promise(() => {})
    const view = mount(throughTheClient(AgentBookButton, f.bridge), { profileSlug: 'quill' })
    await vi.waitFor(
      () => expect(view.host.querySelector('[data-cy="agent-book-unread"]')).not.toBeNull(),
      { timeout: 1000 },
    )
  })

  it('keeps a known unread notice when a later notes reading fails', async () => {
    const f = fixture()
    const view = mount(throughTheClient(AgentBookButton, f.bridge), { profileSlug: 'quill' })
    await vi.waitFor(() =>
      expect(view.host.querySelector('[data-cy="agent-book-unread"]')).not.toBeNull(),
    )
    f.bridge.agentOwnNotesUnread = async () => {
      throw new Error('Fictional interrupted status read')
    }
    f.publish([agentVersion(3)])
    await new Promise((done) => setTimeout(done, 30))
    expect(view.host.querySelector('[data-cy="agent-book-unread"]')).not.toBeNull()
  })

  it('does not reread and acknowledge the same version in a change-notification loop', async () => {
    const f = fixture()
    let broadcasts = 0
    f.markOwnNotesSeen.mockImplementation(async () => {
      // The real host announces successful mark-seen calls, including an unchanged marker.
      // Bound this fixture so a broken feedback loop still lets the assertion run.
      if (++broadcasts <= 3) f.publish([agentVersion()])
      return true
    })
    const view = openBook(f)
    view.q('profile-tab-notes').click()
    await vi.waitFor(() => expect(f.markOwnNotesSeen).toHaveBeenCalled())
    await new Promise((done) => setTimeout(done, 80))
    expect(f.markOwnNotesSeen).toHaveBeenCalledTimes(1)
    expect(view.q('own-notes').textContent).toContain('Keep the agreed scope.')
  })
})
