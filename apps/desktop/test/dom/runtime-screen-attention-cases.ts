import { expect, it, vi } from 'vitest'
import { nextTick, type Component } from 'vue'
import { changed, changedAfterTheReadSpacing, runtime } from './a-card-on-the-screen.fixture'
import { mount } from './harness'
import { standInForMainsCount } from './mains-waiting-count'
import { combinedPersonsQueue } from '../helpers/combined-persons-queue'
import type { PendingCard } from '../../src/shared/question-contracts'
import { usePersonsQueue } from '../../src/renderer/src/lib/persons-queue'
import { permissionDecisionRow, routedPermission } from '../helpers/queue-fixtures'
import type { DesktopAttentionTarget } from '../../src/shared/desktop-attention'
import { workerRows } from './parallel-workers-fixture'
import { runtime as screenRuntime } from './runtime-screen-fixture'

/** A card the host holds for a conversation this window has no transcript of. */
const held: PendingCard = {
  sessionId: 'sess_elsewhere',
  at: Date.now(),
  ordinal: 1,
  provider: 'claude',
  profileId: 'the-helper',
  cwd: '/tmp/probe-folder',
  hasACommander: false,
  asked: {
    type: 'permission_request',
    id: 'perm_1',
    kind: 'command',
    action: 'Bash',
    detail: 'run: touch probe.txt',
    scope: {
      paths: [],
      networkHosts: [],
      persistence: 'once',
      amendments: [],
      availableDecisions: ['allow', 'deny'],
      underDisclosed: false,
    },
  },
}

/**
 * 731 · the rail's badge is the number the main process counts, the same one the Dock shows: the
 * window reads it once, takes every push, and keeps no count of its own.
 */
export function registerRootAttentionCases(RuntimeScreen: Component) {
  it('a settled notification returns from archived history to Waiting on you', async () => {
    const api = window.api
    const archive = 'fictional-archive'
    let clicked: ((targets: readonly DesktopAttentionTarget[]) => void) | undefined
    const subscribe = api.onDesktopAttention
    const listResumable = api.runtime.listResumable
    const searchWork = api.runtime.searchWork
    api.onDesktopAttention = (listener) => {
      clicked = listener
      return () => {
        clicked = undefined
      }
    }
    api.runtime.listResumable = async () => [{ ...workerRows(1)[0]!, worker: undefined }]
    api.runtime.searchWork = async () => ({
      ok: true,
      page: {
        hits: [
          {
            conversation: archive,
            address: 'W90',
            title: 'Archived draft',
            line: 'Archived draft',
            profile: null,
            last_active_at: 1000,
            status: null,
            matched_tasks: [],
            tasks_omitted: 0,
            metadata: { provider: 'claude', archived_at: 2000, title_author: null },
          },
        ],
        searched: 1,
        rows_unread: 0,
        ledgers_skipped: 0,
        complete: true,
        next_cursor: null,
      },
    })
    screenRuntime.resolveLink.mockResolvedValue({
      state: 'archived',
      kind: 'conversation',
      title: 'Archived draft',
      status: 'Archived',
      opens: { sessionId: archive },
    })
    const screen = mount(RuntimeScreen, {})
    try {
      screen.q('rail-waiting').click()
      await expect.poll(() => screen.all('waiting-on-you').length).toBe(1)
      screen.q('command-palette').click()
      const query = '[data-cy="palette-search"]'
      await expect.poll(() => document.querySelector(query)).not.toBeNull()
      const input = document.querySelector<HTMLInputElement>(query)!
      input.value = 'Archived draft'
      input.dispatchEvent(new Event('input', { bubbles: true }))
      const result = `[data-cy="palette-row-open-${archive}"]`
      await expect.poll(() => document.querySelector(result)).not.toBeNull()
      document
        .querySelector<HTMLElement>(result)!
        .dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))
      await expect.poll(() => screen.all('linked-history').length).toBe(1)
      expect(screen.all('waiting-on-you')).toHaveLength(0)
      expect(clicked).toBeDefined()

      clicked!([{ kind: 'question', conversation: 'settled-conversation', id: 'settled-question' }])

      await expect.poll(() => screen.all('waiting-on-you').length).toBe(1)
      expect(screen.all('linked-history')).toHaveLength(0)
      expect(screen.all('attention-request-settled-conversation')).toHaveLength(0)
    } finally {
      try {
        screen.unmount()
      } finally {
        api.onDesktopAttention = subscribe
        api.runtime.listResumable = listResumable
        api.runtime.searchWork = searchWork
      }
    }
  })

  it('a card the host holds is on Waiting on you on connect and again after a reconnect', async () => {
    const answered = runtime.personsQueue.getMockImplementation()!
    const refusal = vi.fn(async () => ({
      outcome: 'refused' as const,
      reason: 'that answer was not taken',
      stillOpen: true,
    }))
    // The screen's store holds the bridge the fixture installed, so the method goes on that one.
    const bridge = window.api.runtime
    const respond = bridge.respondPermission
    bridge.respondPermission = refusal
    runtime.personsQueue.mockImplementation(async () => ({
      ...(await combinedPersonsQueue(runtime)),
      pendingCards: [held],
    }))
    try {
      for (const connection of ['on connect', 'after a reconnect']) {
        const screen = mount(RuntimeScreen, {})
        screen.q('rail-waiting').click()
        await expect
          .poll(() => screen.all('attention-request-sess_elsewhere')[0]?.textContent, {
            message: connection,
          })
          .toContain('run: touch probe.txt')
        if (connection === 'after a reconnect') {
          const card = () => screen.all('attention-request-sess_elsewhere')[0]!
          card().querySelector<HTMLButtonElement>('[data-cy="permission-deny"]')!.click()
          await expect.poll(() => card().textContent).toContain('that answer was not taken')
          expect(refusal).toHaveBeenCalledWith({
            sessionId: 'sess_elsewhere',
            requestId: 'perm_1',
            cardOrdinal: held.ordinal,
            decision: { outcome: 'deny' },
          })
        }
        screen.unmount()
      }
    } finally {
      runtime.personsQueue.mockImplementation(answered)
      bridge.respondPermission = respond
    }
  })

  it('a delayed queue press carries the row it was drawn from after the provider asks again', async () => {
    const queue = usePersonsQueue()
    const request = routedPermission(held.sessionId, held.asked.id, held.at, 'sess_parent')
    let current = { ...held, routed: true as const }
    const read = runtime.personsQueue.getMockImplementation()!
    const bridge = window.api.runtime
    const previousRespond = bridge.respondPermission
    const respond = vi.fn(async () => ({
      outcome: 'refused' as const,
      reason: 'the agent is no longer waiting for an answer to this',
      stillOpen: false,
    }))
    bridge.respondPermission = respond
    runtime.personsQueue.mockImplementation(async () => ({
      ...(await combinedPersonsQueue(runtime)),
      decisions: {
        rows: [permissionDecisionRow(request, () => 'Helper')],
        walk: 'every-conversation-that-routed',
        ledgers: 1,
        rowsUnread: 0,
      },
      pendingCards: [current],
    }))
    const screen = mount(RuntimeScreen, {})
    try {
      const row = () => queue.view.value?.rows.find((one) => one.sessionId === held.sessionId)
      await expect.poll(() => row()?.liveCard?.ordinal).toBe(1)
      const original = row()!
      current = { ...current, ordinal: 2 }
      await changedAfterTheReadSpacing(() => changed({ what: 'persons' }))
      await expect.poll(() => row()?.liveCard?.ordinal).toBe(2)
      expect(row()?.key).toBe(original.key)

      queue.settle(original, original.answers[0]!)
      await expect.poll(() => respond.mock.calls.length).toBe(1)
      expect(respond).toHaveBeenLastCalledWith(expect.objectContaining({ cardOrdinal: 1 }))
      await expect.poll(() => row()?.answers.length).toBe(original.answers.length)
      expect(row()?.refused).toBeNull()

      queue.settle(row()!, row()!.answers[0]!)
      await expect.poll(() => respond.mock.calls.length).toBe(2)
      expect(respond).toHaveBeenLastCalledWith(expect.objectContaining({ cardOrdinal: 2 }))
    } finally {
      screen.unmount()
      runtime.personsQueue.mockImplementation(read)
      bridge.respondPermission = previousRespond
    }
  })

  it('the rail badge is the number main read, then every number main pushes', async () => {
    const main = standInForMainsCount(3)
    const m = mount(RuntimeScreen, {})
    const badge = () => m.all('waiting-badge')[0]?.textContent?.trim()
    await expect.poll(badge).toBe('3')
    expect(main.reads()).toBe(1)
    main.push(5)
    await nextTick()
    expect(badge()).toBe('5')
    main.push(0)
    await nextTick()
    expect(m.all('waiting-badge')).toHaveLength(0)
  })

  it('draws no badge of its own from the queue it reads, and stops listening when it goes', async () => {
    const main = standInForMainsCount(null)
    runtime.personsQueue.mockClear()
    const screen = mount(RuntimeScreen, {})
    await expect.poll(() => runtime.personsQueue.mock.calls.length).toBeGreaterThan(0)
    // Whatever the window's own reads hold, no badge is drawn until main has counted.
    expect(screen.all('waiting-badge')).toHaveLength(0)
    expect(main.listening()).toBe(1)
    screen.unmount()
    expect(main.listening()).toBe(0)
  })
}
