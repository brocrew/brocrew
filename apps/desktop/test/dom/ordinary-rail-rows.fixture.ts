import type { ProviderDescriptor } from '@brobot2/shared'
import { expect } from 'vitest'
import { nextTick } from 'vue'
import SideRail from '../../src/renderer/src/components/SideRail.vue'
import type { ResumableSessionInfo, UnresumableSessionInfo } from '../../src/shared/runtime-ipc'
import { createSessionRecord } from '../../src/renderer/src/lib/session-record'
import { mount, type Mounted } from './harness'
import { listingOf } from '../lib/listing-of'
import type { ListingAnswer } from '../../src/shared/listing-published'

/** What every ordinary host row shares: an idle, finished conversation of a non-BroBot agent. */
export const ordinaryRowBase = {
  provider: 'claude' as const,
  status: 'idle' as const,
  state: { is: 'idle' as const },
  named: null,
  approvalMode: 'ask' as const,
  profileId: 'recipe-worker',
  reasoningEffort: null,
  model: null,
  planMode: null,
  adoptedAt: null,
  hasTranscript: true,
  child: null,
  lastEnding: 'completed' as const,
}

/** A conversation this window holds — its row is drawn from its record. */
export const heldRecord = (
  sessionId: string,
  cwd: string,
  now: number,
  profileId = 'recipe-worker',
): unknown => {
  const record = createSessionRecord(sessionId)
  record.meta = {
    sessionId,
    provider: 'claude',
    cwd,
    profileId,
    ref: { provider: 'claude', sessionId: 'live', cwd, rotation: 0 },
    approvalMode: 'ask',
    planNeedsGoAhead: false,
    liveness: { state: 'live', since: now },
  } as never
  return record
}

export type RailApi = {
  runtime: {
    listConversations?: () => Promise<ListingAnswer>
    listResumable?: () => Promise<ResumableSessionInfo[]>
    listUnresumable?: () => Promise<UnresumableSessionInfo[]>
    providerCatalogue?: () => Promise<readonly ProviderDescriptor[]>
  }
}

export const stubbed = (): { api?: RailApi } => window as unknown as { api?: RailApi }

/** An ordinary conversation nothing runs: the host lists it, idle. */
export const openableRow = (cwd: string, updatedAt: number): ResumableSessionInfo => ({
  ...ordinaryRowBase,
  cwd,
  updatedAt,
  running: 'not-running',
  sessionId: 'sess_openable',
  ref: { provider: 'claude', sessionId: 'thread-1', cwd, rotation: 0 },
  resumeRefusal: null,
})

/** A macrotask and a tick: the fetch is a `Promise.all` inside a `try`, whose hops are not a test's. */
export const settleTheRail = async (): Promise<void> => {
  await new Promise((resolve) => setTimeout(resolve, 0))
  await nextTick()
}

/** The host's two lists, as the rail reads them; the catalogue is read only where it is given. */
export type RailRows = {
  resumable?: readonly ResumableSessionInfo[]
  unresumable?: readonly UnresumableSessionInfo[]
  providerCatalogue?: () => Promise<readonly ProviderDescriptor[]>
}

/**
 * The rail over a stubbed pair of host lists, once they have been read: the props a test gives
 * are laid over a rail with nothing open and nothing active. A test that waits for more than the
 * lists (a paint, say) gives its own `settle`.
 */
export async function railOver(
  rows: RailRows,
  props: Record<string, unknown>,
  size: { width: number; height?: number; settle?: () => Promise<void> },
): Promise<Mounted> {
  stubbed().api = {
    runtime: {
      listConversations: listingOf(
        async () => rows.resumable ?? [],
        async () => rows.unresumable ?? [],
      ),
      listResumable: () => Promise.resolve([...(rows.resumable ?? [])]),
      listUnresumable: () => Promise.resolve([...(rows.unresumable ?? [])]),
      ...(rows.providerCatalogue ? { providerCatalogue: rows.providerCatalogue } : {}),
    },
  }
  const m = mount(
    SideRail,
    { open: [], activeId: null, place: null, ...props },
    { width: size.width, height: size.height ?? 900 },
  )
  await (size.settle ?? settleTheRail)()
  return m
}

/**
 * The row count that makes a fetch that never landed loud: one row per conversation this window
 * holds, plus one per listed row it does not (a host row this window also holds is drawn once, from
 * its record), and none for a row found in a person's own folder or restored from a bundle.
 */
export function expectEveryListedRowDrawn(
  m: Mounted,
  rows: RailRows,
  open: readonly { sessionId: string }[] = [],
): void {
  const held = new Set(open.map((record) => record.sessionId))
  const expected =
    held.size +
    [...(rows.resumable ?? []), ...(rows.unresumable ?? [])].filter(
      (session) =>
        !held.has(session.sessionId) &&
        !('foundInUserHome' in session && session.foundInUserHome) &&
        !('restoredFromBundle' in session && session.restoredFromBundle),
    ).length
  expect(
    m.host.querySelectorAll('[data-cy^="open-session-"]'),
    'the stubbed fetch never reached the rail',
  ).toHaveLength(expected)
}

/**
 * The rail over a stubbed pair of host lists, with every press it raises collected, and the row
 * count checked: a fetch that never landed is loud instead of leaving every "the rail does not show
 * X" true by default.
 */
export async function railCountingPresses(
  rows: RailRows,
  props: Record<string, unknown>,
  width: number,
): Promise<Mounted & { selected: string[] }> {
  const selected: string[] = []
  const m = await railOver(
    rows,
    { onSelect: (id: string) => selected.push(id), ...props },
    { width },
  )
  expectEveryListedRowDrawn(m, rows, props.open as { sessionId: string }[] | undefined)
  return Object.assign(m, { selected })
}

/** The session ids of the drawn rows, top to bottom. */
export const drawnOrder = (m: Mounted): string[] =>
  [...m.host.querySelectorAll<HTMLElement>('[data-cy^="open-session-"]')].map(
    (row) => row.getAttribute('data-session-id') ?? '',
  )

/** One row's status line — the `<small>` that carries the standing. */
export const standingOf = (m: Mounted, sessionId: string): HTMLElement => {
  const line = m.q(`open-session-${sessionId}`).querySelector<HTMLElement>('small[data-standing]')
  expect(line, `open-session-${sessionId} has no status line`).not.toBeNull()
  return line!
}

/** A text with its runs of whitespace folded, so a template's line breaks do not decide an answer. */
export const said = (el: Element): string => (el.textContent ?? '').replace(/\s+/g, ' ').trim()

/** A personal Claude conversation found in its provider home: it stays off the rail's list. */
export const userHomeRow = (now: number, reason: string): UnresumableSessionInfo => ({
  sessionId: 'sess_userhome',
  provider: 'claude',
  cwd: '/Users/alex/dev/other/thing',
  status: 'ended',
  running: 'not-running',
  state: { is: 'idle' },
  named: null,
  profileId: null,
  adoptedAt: now - 172_800_000,
  updatedAt: now - 7_200_000,
  hasTranscript: true,
  lastEnding: 'completed',
  foundInUserHome: true,
  restoredFromBundle: false,
  reason,
})
