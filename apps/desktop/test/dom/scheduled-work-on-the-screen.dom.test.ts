import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, provide, type Component } from 'vue'
import AppMessageEntry from '../../src/renderer/src/components/AppMessageEntry.vue'
import MessageLinks from '../../src/renderer/src/components/MessageLinks.vue'
import QueuedMessage from '../../src/renderer/src/components/QueuedMessage.vue'
import ScheduledPage from '../../src/renderer/src/components/ScheduledPage.vue'
import SideRail from '../../src/renderer/src/components/SideRail.vue'
import ToastStack from '../../src/renderer/src/components/ToastStack.vue'
import { CLIENT_PROVIDERS } from '../../src/renderer/src/client-provider/injection'
import { desktopProviderApi } from '../../src/renderer/src/client-provider/window'
import { forgetScheduledWork } from '../../src/renderer/src/composables/useScheduledWork'
import type { ResolvedMessageLink } from '../../src/renderer/src/lib/message-links'
import { useOverlays } from '../../src/renderer/src/lib/overlay-store'
import { clockTime, dayAndClockFormat } from '../../src/shared/clock'
import { readLocalTimeFrom } from '../../src/shared/local-time'
import type { ClientApi } from '../../src/shared/client-api'
import type {
  ScheduledOccurrence,
  ScheduledWorkClient,
  ScheduledWorkRow,
} from '../../src/shared/scheduled-work-contract'
import { inertDesktop } from '../lib/inert-window-api'
import { listingOf } from '../lib/listing-of'
import { expandAgentCards, mount, unmountAll, type Mounted } from './harness'

// The Mac's clock is UTC here, and "now" is a fixed 20 Nov 2026 at 10:00.
const NOW = Date.UTC(2026, 10, 20, 10, 0)
const MIN = 60_000
const at = (days: number, hour: number, minute = 0) => Date.UTC(2026, 10, 20 + days, hour, minute)

const ADA = { conversation: 'sess_ada', title: 'Ada', named: 'W2.1 · Atlas launch' }
const BROBOT = { conversation: 'sess_bro', title: 'BroBot', named: 'W1 · Product' }
const YOU = { kind: 'person' } as const
const to = (conversation: string, title: string, named: string) =>
  ({ kind: 'conversation', conversation, title, named }) as const

function row(over: Partial<ScheduledWorkRow> & Pick<ScheduledWorkRow, 'id'>): ScheduledWorkRow {
  return {
    kind: 'reminder',
    from: ADA,
    to: YOU,
    title: 'Check the Atlas release notes',
    text: 'Check the Atlas release notes before the launch call.',
    nextDueAt: null,
    dailyAt: null,
    everyHours: null,
    held: null,
    lastDelivery: null,
    reminderOccurrences: [],
    ...over,
  }
}

const delivered = (
  dueAt: number,
  over: Partial<NonNullable<ScheduledWorkRow['lastDelivery']>> = {},
) => ({
  dueAt,
  deliveredAt: dueAt,
  dismissed: false,
  needsToast: false,
  link: null,
  ...over,
})

const occurrence = (dueAt: number, needsToast = false) => ({
  dueAt,
  deliveredAt: dueAt,
  needsToast,
})

const ROWS: ScheduledWorkRow[] = [
  row({
    id: 'brobot-to-bo',
    kind: 'work',
    from: BROBOT,
    to: to('sess_bo', 'Bo', 'W3.1 · Weekly report'),
    title: 'Run the weekly report',
    everyHours: 2,
    nextDueAt: at(2, 14),
  }),
  row({ id: 'ada-to-you', nextDueAt: at(1, 9), everyHours: 2 }),
  row({
    id: 'ada-to-ali',
    to: to('sess_ali', 'Ali', 'W5.1 · Contact form'),
    title: 'Retest the contact form',
    nextDueAt: NOW - 90 * MIN,
    held: 'stopped',
  }),
  row({
    id: 'ada-to-ada',
    to: to('sess_ada', 'Ada', 'W2.1 · Atlas launch'),
    title: 'Re-read the press kit notes',
    nextDueAt: at(1, 16),
  }),
  row({
    id: 'brobot-to-you',
    from: BROBOT,
    title: 'Approve the banner colour',
    lastDelivery: delivered(at(0, 8), { dismissed: true }),
  }),
  row({
    id: 'daily-standup',
    title: 'Write the standup notes',
    nextDueAt: at(1, 6),
    dailyAt: '06:00',
    lastDelivery: delivered(at(0, 6)),
    reminderOccurrences: [occurrence(at(0, 6))],
  }),
]

const STANDUP_DUE = `daily-standup@${String(at(0, 6))}`

interface Stub extends ScheduledWorkClient {
  rows: readonly ScheduledWorkRow[]
  claimDesktopReminderToast(occurrence: ScheduledOccurrence): Promise<boolean>
  changed(): void
}

function stub(rows: readonly ScheduledWorkRow[], claim = true): Stub {
  const listeners = new Set<() => void>()
  // Like the store, a claim is handed out once.
  const claimed = new Set<string>()
  const made: Stub = {
    rows,
    readScheduledWork: vi.fn(async () => made.rows),
    cancelScheduledWork: vi.fn(async () => true),
    dismissScheduledReminder: vi.fn(async () => true),
    claimDesktopReminderToast: vi.fn(async ({ id, dueAt }) => {
      const key = `${id}@${String(dueAt)}`
      const won = claim && !claimed.has(key)
      claimed.add(key)
      return won
    }),
    onScheduledWorkChanged: vi.fn((listener: () => void) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    }),
    changed: () => listeners.forEach((listener) => listener()),
  }
  return made
}

function under(component: Component, scheduledWork: Stub): Component {
  const client = Object.create(desktopProviderApi, {
    scheduledWork: { get: () => scheduledWork },
    desktop: {
      get: () => ({
        ...inertDesktop,
        ...desktopProviderApi.desktop,
        claimDesktopReminderToast: scheduledWork.claimDesktopReminderToast,
      }),
    },
  }) as ClientApi
  return defineComponent({
    inheritAttrs: false,
    setup(_, { attrs }) {
      provide(CLIENT_PROVIDERS, client)
      return () => h(component, attrs)
    },
  })
}

async function settled(): Promise<void> {
  for (let turn = 0; turn < 4; turn += 1) {
    await nextTick()
    await new Promise((done) => setTimeout(done, 0))
  }
}

async function page(work: Stub): Promise<Mounted> {
  const m = mount(under(ScheduledPage, work), {}, { width: 1100, height: 900 })
  await settled()
  return m
}

const rowIds = (m: Mounted, section: string): string[] =>
  [...m.q(`scheduled-${section}`).querySelectorAll<HTMLElement>('li.entry')].map((li) =>
    li.dataset['cy']!.replace('scheduled-row-', ''),
  )

const rowIn = (m: Mounted, section: string, id: string): HTMLElement =>
  m.q(`scheduled-${section}`).querySelector<HTMLElement>(`[data-cy="scheduled-row-${id}"]`)!

const words = (row: HTMLElement, part: 'title' | 'meta' | 'line' | 'badge'): string | undefined =>
  row.querySelector(`.${part}`)?.textContent ?? undefined

async function showTab(m: Mounted, tab: 'open' | 'delivered'): Promise<void> {
  m.q(`scheduled-tab-${tab}`).click()
  await settled()
}

beforeEach(() => {
  vi.spyOn(Date, 'now').mockReturnValue(NOW)
  readLocalTimeFrom(() => ({ before: 0, changes: [], rule: null }))
})

afterEach(() => {
  unmountAll()
  forgetScheduledWork()
  for (const toast of useOverlays().toasts.value) useOverlays().dismiss(toast.id)
  readLocalTimeFrom(() => null)
  Reflect.deleteProperty(window, 'api')
  vi.restoreAllMocks()
})

describe('the Scheduled entry in the rail', () => {
  it('sits right under Waiting on you, counts what is upcoming and goes to the page', async () => {
    window.api = {
      runtime: {
        listConversations: listingOf((async () => []) as never),
        listResumable: async () => [],
        listUnresumable: async () => [],
      },
    } as never
    const go = vi.fn()
    const m = mount(
      under(SideRail, stub(ROWS)),
      { open: [], activeId: null, place: 'scheduled', onGo: go },
      { width: 260, height: 900 },
    )
    await settled()
    const entry = m.q('rail-scheduled')
    expect(m.host.querySelector('.rail-destinations')!.firstElementChild).toBe(entry)
    expect(entry.querySelector('strong')!.textContent).toBe('Scheduled')
    expect(entry.querySelector('use')!.getAttribute('href')).toBe('#i-clock')
    // Five rows have a next time; the delivered one does not.
    expect(m.q('scheduled-count').textContent!.trim()).toBe('5')
    expect(entry.classList.contains('active')).toBe(true)
    entry.click()
    expect(go).toHaveBeenCalledWith('scheduled')
  })
})

describe('the Scheduled page', () => {
  it('keeps Due and Upcoming on one tab and Delivered on another, under one caption', async () => {
    const m = await page(stub(ROWS))
    expect(m.q('scheduled-caption').textContent!.trim()).toBe('1 due · 5 upcoming')
    expect(m.all('scheduled-tab-open')).toHaveLength(1)
    expect(m.q('scheduled-tab-open').getAttribute('aria-selected')).toBe('true')
    expect(m.all('scheduled-section').map((one) => one.querySelector('h2')!.textContent)).toEqual([
      'Due',
      'Upcoming',
    ])
    expect(rowIds(m, 'due')).toEqual([STANDUP_DUE])
    expect(rowIds(m, 'upcoming')).toEqual([
      'ada-to-ali',
      'daily-standup',
      'ada-to-you',
      'ada-to-ada',
      'brobot-to-bo',
    ])
    await showTab(m, 'delivered')
    expect(m.q('scheduled-tab-delivered').getAttribute('aria-selected')).toBe('true')
    expect(m.all('scheduled-section').map((one) => one.querySelector('h2')!.textContent)).toEqual([
      'Delivered',
    ])
    expect(rowIds(m, 'delivered')).toEqual(['brobot-to-you'])
  })

  it('moves between its tabs with the arrow keys, Home and End, like the other tab strips', async () => {
    const m = await page(stub(ROWS))
    const press = async (tab: 'open' | 'delivered', key: string): Promise<void> => {
      m.q(`scheduled-tab-${tab}`).dispatchEvent(
        new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }),
      )
      await settled()
    }
    const selected = (tab: 'open' | 'delivered'): void => {
      expect(m.q(`scheduled-tab-${tab}`).getAttribute('aria-selected')).toBe('true')
      expect(m.q(`scheduled-tab-${tab}`).tabIndex).toBe(0)
      expect(document.activeElement).toBe(m.q(`scheduled-tab-${tab}`))
    }
    expect(m.q('scheduled-tab-delivered').tabIndex).toBe(-1)
    await press('open', 'ArrowRight')
    selected('delivered')
    expect(m.q('scheduled-tab-open').tabIndex).toBe(-1)
    expect(rowIds(m, 'delivered')).toEqual(['brobot-to-you'])
    await press('delivered', 'ArrowRight')
    selected('open')
    await press('open', 'ArrowLeft')
    selected('delivered')
    await press('delivered', 'Home')
    selected('open')
    await press('open', 'End')
    selected('delivered')
  })

  it('says each row’s title, time, who it is from and to, and a Work tag', async () => {
    const m = await page(stub(ROWS))
    const you = rowIn(m, 'upcoming', 'ada-to-you')
    expect(words(you, 'title')).toBe('Check the Atlas release notes')
    expect(words(you, 'meta')).toBe(dayAndClockFormat(at(1, 9)))
    expect(words(you, 'line')).toBe('W2.1 · Atlas launch → you · every 2 hours')
    expect(words(you, 'badge')).toBeUndefined()
    const bo = rowIn(m, 'upcoming', 'brobot-to-bo')
    expect(words(bo, 'title')).toBe('Run the weekly report')
    expect(words(bo, 'badge')).toBe('Work')
    expect(words(bo, 'line')).toBe('W1 · Product → W3.1 · Weekly report · every 2 hours')
    expect(words(rowIn(m, 'due', STANDUP_DUE), 'meta')).toBe(`due today ${clockTime(at(0, 6))}`)
    await showTab(m, 'delivered')
    const done = rowIn(m, 'delivered', 'brobot-to-you')
    expect(words(done, 'meta')).toBe(`delivered today ${clockTime(at(0, 8))}`)
    expect(done.querySelector('button.bb-button')).toBeNull()
  })

  it('says a held row is held and why, and a repeating row’s repeat', async () => {
    const m = await page(stub(ROWS))
    const held = rowIn(m, 'upcoming', 'ada-to-ali')
    expect(words(held, 'meta')).toBe(`held since today ${clockTime(NOW - 90 * MIN)}`)
    expect(words(held, 'line')).toBe('W2.1 · Atlas launch → W5.1 · Contact form · Ali is stopped')
    for (const section of ['due', 'upcoming']) {
      const id = section === 'due' ? STANDUP_DUE : 'daily-standup'
      expect(words(rowIn(m, section, id), 'line')).toBe(
        'W2.1 · Atlas launch → you · every day 06:00',
      )
    }
  })

  it('shows five delivered rows, and Show more adds ten', async () => {
    const many = Array.from({ length: 17 }, (_, i) =>
      row({ id: `done-${String(i)}`, lastDelivery: delivered(at(0, 1) - i * MIN) }),
    )
    const m = await page(stub(many))
    await showTab(m, 'delivered')
    expect(rowIds(m, 'delivered')).toHaveLength(5)
    m.q('scheduled-more').click()
    await settled()
    expect(rowIds(m, 'delivered')).toHaveLength(15)
    m.q('scheduled-more').click()
    await settled()
    expect(rowIds(m, 'delivered')).toHaveLength(17)
    expect(m.all('scheduled-more')).toHaveLength(0)
  })

  /** The row's own button: Cancel for an upcoming one, Dismiss for a due one. */
  const rowButton = (m: Mounted, section: string, id: string): HTMLButtonElement =>
    rowIn(m, section, id).querySelector<HTMLButtonElement>('button.bb-button')!
  const said = (m: Mounted): string => m.q('cancel-schedule').textContent!.replace(/\s+/g, ' ')

  it('Cancel asks first and names what it would cancel, and Dismiss dismisses at once', async () => {
    const work = stub(ROWS)
    const m = await page(work)
    rowButton(m, 'upcoming', 'brobot-to-bo').click()
    await settled()
    expect(work.cancelScheduledWork).not.toHaveBeenCalled()
    expect(said(m)).toContain('Cancel this work?')
    expect(said(m)).toContain('Run the weekly report')
    expect(said(m)).toContain('W1 · Product → W3.1 · Weekly report')
    expect(said(m)).toContain('every 2 hours')
    // Enter right after opening must not be the press that cancels.
    expect(document.activeElement).not.toBe(m.q('cancel-schedule-confirm'))
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await settled()
    expect(m.all('cancel-schedule')).toHaveLength(0)
    rowButton(m, 'upcoming', 'ada-to-ada').click()
    await settled()
    expect(said(m)).toContain('Cancel this reminder?')
    m.q('cancel-schedule-keep').click()
    await settled()
    expect(m.all('cancel-schedule')).toHaveLength(0)
    expect(work.cancelScheduledWork).not.toHaveBeenCalled()

    const dismiss = rowButton(m, 'due', STANDUP_DUE)
    expect(dismiss.textContent!.trim()).toBe('Dismiss')
    dismiss.click()
    await settled()
    expect(work.dismissScheduledReminder).toHaveBeenCalledWith({
      id: 'daily-standup',
      dueAt: at(0, 6),
    })
  })

  it('keeps the long conversation link and both buttons inside the confirmation', async () => {
    const named =
      'W1 · Quarterly shipment readiness and stock reconciliation for partner warehouses, deliveries and purchasing forecasts'
    const scheduled = row({
      id: 'long-name',
      kind: 'work',
      from: { ...BROBOT, named },
      nextDueAt: at(1, 10),
    })
    const m = await page(stub([scheduled]))
    rowButton(m, 'upcoming', 'long-name').click()
    await settled()

    const dialog = m.q('cancel-schedule')
    const link = dialog.querySelector<HTMLButtonElement>('[data-cy="message-link"]')!
    expect(link.textContent).toBe(named)
    const right = dialog.getBoundingClientRect().right
    expect(link.getBoundingClientRect().right).toBeLessThanOrEqual(right)
    expect(link.scrollWidth).toBeLessThanOrEqual(link.clientWidth + 1)
    for (const cy of ['cancel-schedule-keep', 'cancel-schedule-confirm'])
      expect(m.q(cy).getBoundingClientRect().right).toBeLessThanOrEqual(right)
  })

  it('the confirmation cancels, with the reason only when one is typed', async () => {
    const work = stub(ROWS)
    const m = await page(work)
    rowButton(m, 'upcoming', 'ada-to-ada').click()
    await settled()
    m.q('cancel-schedule-confirm').click()
    await settled()
    expect(work.cancelScheduledWork).toHaveBeenLastCalledWith({ id: 'ada-to-ada' })
    expect(m.all('cancel-schedule')).toHaveLength(0)

    rowButton(m, 'upcoming', 'ada-to-you').click()
    await settled()
    const reason = m.q('cancel-schedule-reason') as HTMLTextAreaElement
    expect(reason.classList).toContain('note-box')
    expect(reason.placeholder).toBe('Tell the agent why (optional)')
    reason.value = 'We talk every day now.'
    reason.dispatchEvent(new Event('input', { bubbles: true }))
    await settled()
    m.q('cancel-schedule-confirm').click()
    await settled()
    expect(work.cancelScheduledWork).toHaveBeenLastCalledWith({
      id: 'ada-to-you',
      reason: 'We talk every day now.',
    })
    // The next one starts with an empty box.
    rowButton(m, 'upcoming', 'brobot-to-bo').click()
    await settled()
    expect((m.q('cancel-schedule-reason') as HTMLTextAreaElement).value).toBe('')
  })

  it('keeps the question and the reason until the schedule is really cancelled', async () => {
    const work = stub(ROWS)
    vi.mocked(work.cancelScheduledWork).mockRejectedValueOnce(new Error('the database is busy'))
    const m = await page(work)
    rowButton(m, 'upcoming', 'ada-to-ada').click()
    await settled()
    const reason = m.q('cancel-schedule-reason') as HTMLTextAreaElement
    reason.value = 'No longer needed.'
    reason.dispatchEvent(new Event('input', { bubbles: true }))
    await settled()
    m.q('cancel-schedule-confirm').click()
    await settled()
    expect(said(m)).toContain('Couldn’t cancel it.')
    expect((m.q('cancel-schedule-reason') as HTMLTextAreaElement).value).toBe('No longer needed.')
    m.q('cancel-schedule-confirm').click()
    await settled()
    expect(work.cancelScheduledWork).toHaveBeenLastCalledWith({
      id: 'ada-to-ada',
      reason: 'No longer needed.',
    })
    expect(m.all('cancel-schedule')).toHaveLength(0)
  })

  it('says so when the schedule went while the question was open', async () => {
    const work = stub(ROWS)
    const m = await page(work)
    rowButton(m, 'upcoming', 'ada-to-ada').click()
    await settled()
    work.rows = ROWS.filter((one) => one.id !== 'ada-to-ada')
    work.changed()
    await settled()
    // It ran, or was cancelled somewhere else: it says neither.
    expect(said(m)).toContain('It’s no longer scheduled.')
    expect(m.all('cancel-schedule-confirm')).toHaveLength(0)
    expect(m.all('cancel-schedule-reason')).toHaveLength(0)
  })

  it('a daily reminder left undismissed twice is due twice, each dismissed at its own time', async () => {
    const work = stub([
      row({
        id: 'water',
        title: 'Water the plants',
        nextDueAt: at(1, 6),
        dailyAt: '06:00',
        lastDelivery: delivered(at(0, 6)),
        reminderOccurrences: [occurrence(at(0, 6)), occurrence(at(-1, 6))],
      }),
    ])
    const m = await page(work)
    const yesterday = `water@${String(at(-1, 6))}`
    const today = `water@${String(at(0, 6))}`
    expect(rowIds(m, 'due')).toEqual([yesterday, today])
    expect(m.q('scheduled-caption').textContent!.trim()).toBe('2 due · 1 upcoming')
    expect(m.all('scheduled-section').map((one) => one.querySelector('h2')!.textContent)).toEqual([
      'Due',
      'Upcoming',
    ])
    expect(words(rowIn(m, 'due', yesterday), 'meta')).toBe(`due ${dayAndClockFormat(at(-1, 6))}`)
    for (const [key, dueAt] of [
      [yesterday, at(-1, 6)],
      [today, at(0, 6)],
    ] as const) {
      rowIn(m, 'due', key).querySelector<HTMLButtonElement>('button.bb-button')!.click()
      await settled()
      expect(work.dismissScheduledReminder).toHaveBeenLastCalledWith({ id: 'water', dueAt })
    }
    expect(work.dismissScheduledReminder).toHaveBeenCalledTimes(2)
  })

  it('reads again when the schedule changes', async () => {
    const work = stub([])
    const m = await page(work)
    expect(m.q('scheduled-empty').textContent!.trim()).toBe('Nothing scheduled.')
    work.rows = ROWS
    work.changed()
    await settled()
    await showTab(m, 'delivered')
    expect(rowIds(m, 'delivered')).toEqual(['brobot-to-you'])
  })

  it('says a repeat in minutes, hours or days, with no decimals', async () => {
    const m = await page(
      stub([
        row({ id: 'five-minutes', nextDueAt: at(1, 9), everyHours: 5 / 60 }),
        row({ id: 'two-days', nextDueAt: at(1, 10), everyHours: 48 }),
      ]),
    )
    expect(words(rowIn(m, 'upcoming', 'five-minutes'), 'line')).toBe(
      'W2.1 · Atlas launch → you · every 5 minutes',
    )
    expect(words(rowIn(m, 'upcoming', 'two-days'), 'line')).toBe(
      'W2.1 · Atlas launch → you · every 2 days',
    )
  })

  it('names each conversation with the app’s conversation link, and a press opens it', async () => {
    const resolve = vi.fn<(target: string) => Promise<ResolvedMessageLink>>(async (target) => ({
      state: 'available',
      kind: 'conversation',
      title: target,
      status: 'Idle',
      opens: { sessionId: decodeURIComponent(target.split('/').pop()!) },
    }))
    const open = vi.fn<(answer: ResolvedMessageLink) => Promise<boolean>>(async () => true)
    const inLinks = defineComponent({
      setup: () => () =>
        h(MessageLinks, { resolve, press: () => open }, () => h(under(ScheduledPage, stub(ROWS)))),
    })
    const m = mount(inLinks, {}, { width: 1100, height: 900 })
    await settled()
    const bo = rowIn(m, 'upcoming', 'brobot-to-bo')
    const links = [...bo.querySelectorAll<HTMLButtonElement>('[data-cy="message-link"]')]
    expect(links.map((link) => link.textContent)).toEqual(['W1 · Product', 'W3.1 · Weekly report'])
    expect(links.map((link) => link.closest('button.head'))).toEqual([null, null])
    const toYou = rowIn(m, 'upcoming', 'ada-to-you')
    expect(toYou.querySelectorAll('[data-cy="message-link"]')).toHaveLength(1)
    links[1]!.click()
    await expect.poll(() => open.mock.calls.length).toBe(1)
    expect(open.mock.calls[0]![0].opens).toEqual({ sessionId: 'sess_bo' })
    expect(document.querySelector('[data-cy="scheduled-job-dialog"]')).toBeNull()
  })

  it('opens a row in the job dialog with BroCrew’s own words', async () => {
    const m = await page(stub(ROWS))
    rowIn(m, 'upcoming', 'ada-to-you').querySelector<HTMLElement>('.head')!.click()
    await settled()
    const dialog = document.querySelector<HTMLElement>('[data-cy="scheduled-job-dialog"]')!
    expect(dialog).not.toBeNull()
    expect(dialog.querySelector('h2')!.textContent).toContain('Reminder')
    expect(dialog.querySelector('[data-cy="scheduled-job-time"]')!.textContent!.trim()).toBe(
      `${dayAndClockFormat(at(1, 9))} · every 2 hours`,
    )
    expect(dialog.querySelector('[data-cy="scheduled-job-prompt"]')!.textContent).toBe(
      'Check the Atlas release notes before the launch call.',
    )
    expect(dialog.querySelector('[data-cy="scheduled-job-copy-note"]')!.textContent!.trim()).toBe(
      'From Ada to you.',
    )
    expect(dialog.textContent).not.toContain('Provider')
  })
})

describe('a reminder for the person comes due', () => {
  const due = row({
    id: 'ada-to-you',
    title: 'Check the Atlas release notes',
    lastDelivery: delivered(at(0, 9), { needsToast: true }),
    reminderOccurrences: [occurrence(at(0, 9), true)],
  })

  async function screen(work: Stub): Promise<Mounted> {
    mount(ToastStack, {}, { width: 320, height: 200 })
    const m = await page(work)
    return m
  }

  const toasts = () =>
    [...document.querySelectorAll<HTMLElement>('[data-cy="toast"]')].map((one) =>
      one.textContent!.trim(),
    )

  it('shows the usual toast once, for a claim that succeeds', async () => {
    const work = stub([due])
    await screen(work)
    expect(work.claimDesktopReminderToast).toHaveBeenCalledWith({
      id: 'ada-to-you',
      dueAt: at(0, 9),
    })
    expect(toasts()).toEqual(['Reminder from Ada: check the Atlas release notes'])
    work.changed()
    await settled()
    expect(toasts()).toHaveLength(1)
  })

  it('claims each occurrence that needs a toast', async () => {
    const work = stub([
      { ...due, reminderOccurrences: [occurrence(at(-1, 9), true), occurrence(at(0, 9), true)] },
    ])
    await screen(work)
    expect(work.claimDesktopReminderToast).toHaveBeenCalledWith({
      id: 'ada-to-you',
      dueAt: at(-1, 9),
    })
    expect(work.claimDesktopReminderToast).toHaveBeenCalledWith({
      id: 'ada-to-you',
      dueAt: at(0, 9),
    })
    expect(toasts()).toHaveLength(2)
  })

  it('shows nothing for a claim another window won', async () => {
    const work = stub([due], false)
    await screen(work)
    expect(work.claimDesktopReminderToast).toHaveBeenCalledTimes(1)
    expect(toasts()).toEqual([])
  })

  it('keeps the reminder under Due after the toast', async () => {
    const work = stub([due])
    const m = await screen(work)
    expect(rowIds(m, 'due')).toEqual([`ada-to-you@${String(at(0, 9))}`])
    expect(work.dismissScheduledReminder).not.toHaveBeenCalled()
  })
})

describe('a scheduled reminder in a conversation', () => {
  it('is a dated notice marked Scheduled reminder, with its words', async () => {
    const text = 'Check the Atlas release notes\nRead them before the launch call.'
    const m = mount(AppMessageEntry, {
      item: { kind: 'appNotice', id: 'n1', notice: 'a-scheduled-reminder', text, at: NOW },
    })
    await expandAgentCards(m)
    expect(m.host.querySelector('.exchange-heading')!.textContent).toBe(
      'This app · Scheduled reminder',
    )
    expect(m.q('app-notice-message').textContent!.trim()).toBe(text)
    expect(m.q('app-notice-message').dataset['at']).toBe(clockTime(NOW))
  })

  it('is held, not sent, while it waits in a conversation that is not running', () => {
    const item = {
      kind: 'queued',
      id: 'q1',
      text: 'Read them before the launch call.',
      at: NOW,
      outcome: null,
      appNotice: 'a-scheduled-reminder',
    }
    const m = mount(QueuedMessage, { item, withItsNextMessage: true })
    expect(m.q('queued-state').textContent!.trim()).toBe('held · not sent')
  })
})
