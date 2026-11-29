import type {
  AboutWork,
  LedgerWalk,
  LedgerWalkKind,
  PersonsDecision,
  PersonsQuestion,
  RequestOnlyAPersonCanSettle,
  RoutedRequest,
  WorkInHand,
} from '../../src/shared/question-contracts'
import { expect } from 'vitest'
import { page } from 'vitest/browser'
import { defineComponent, h, nextTick, type PropType } from 'vue'
import CapabilitiesSheet from '../../src/renderer/src/components/CapabilitiesSheet.vue'
import OverlayHost from '../../src/renderer/src/components/OverlayHost.vue'
import { usePersonsQueue, type PersonsQueueRow } from '../../src/renderer/src/lib/persons-queue'
import type { AttentionDecision, AttentionRequest } from '../../src/renderer/src/lib/attention'
import { decisionReading, readingSentence } from '../../src/shared/questions'
import type { AgentIdentities } from '../../src/shared/runtime-ipc'
import {
  mount,
  unmountAll,
  type Mounted,
  permission as permissionEvent,
  permissionOnQueue,
} from './harness'
import { routedProviderQuestion } from '../helpers/queue-fixtures'

/**
 * The person's queue as the window holds it: the requests it is handed, the rows it is supplied,
 * the overlay it is drawn in, and the helpers that walk its focus.
 */

/* ------------------------------------------------------------------------------ the fixtures */

export const NOW = 1_700_000_000_000
const ORIGINAL = { width: window.innerWidth, height: window.innerHeight }

const queue = usePersonsQueue()
export let travelled: PersonsQueueRow[] = []
/** ⚑ **434** — what was settled HERE, and what was taken over without leaving. */
export let settled: { row: PersonsQueueRow; decision: AttentionDecision }[] = []
export let takenOver: PersonsQueueRow[] = []

const identities = (): AgentIdentities => ({
  identities: [
    {
      id: 'agp:default:pm',
      slug: 'pm',
      displayName: null,
      createdAt: NOW,
      // ⚑ **598 · who brought it into being** — null is *nobody recorded it*; see `AgentIdentity.createdBy`.
      createdBy: null,
      provider: null,
      // ⚑ **516** — presence IS the grant, so an empty list is *granted none*, not *not chosen*.
      externalMcpServerIds: [],
    },
  ],
  foldersWithoutARow: [],
  use: [],
  defaultApprovalMode: 'ask',
  // ⚑ **516** — the global registry, carried on the same read; empty is a real answer.
  externalMcpServers: [],
})

const NAME = (id: string): string => id.replace('sess_', '')

/**
 * ⚑ **613 · the marked NAME on a hop, and never the act beside it.** ⛔ A hop draws two spans and
 * both carry a `data-cy`, so `span[data-cy]` reads the chain twice; this names the two marks a
 * participant can carry — `PersonsQueueHop.you` decides which.
 */
export const NAMED = '[data-cy="persons-queue-hop"], [data-cy="persons-queue-you"]'

export function routed(
  over: Partial<RoutedRequest> & { requestId: string; askedBy: string },
): RoutedRequest {
  return {
    parent: 'sess_pm-alpha',
    went: { is: 'the-parent', to: 'the-parent' },
    at: NOW,
    state: 'open',
    endedAt: null,
    escalatedAt: NOW + 30_000,
    ...over,
  }
}

export function asked(
  over: Partial<RoutedRequest> & {
    requestId: string
    askedBy: string
    work?: readonly WorkInHand[]
    about?: AboutWork
  },
  openQuestionOf: (sessionId: string) => RoutedRequest | null = () => null,
): PersonsQuestion {
  const request = routed(over)
  return routedProviderQuestion(request, NAME, openQuestionOf, {
    work: over.work,
    about: over.about,
  })
}

export const ONE = [asked({ requestId: 'req_1', askedBy: 'sess_worker-7' })]

/**
 * ⛔ **403's population: a request that never travelled.** One hop, `because` set, and the age is
 * the routing's own stamp because nothing ever escalated it.
 */
export function onlyAPersons(
  over: Partial<RoutedRequest> & { requestId: string; askedBy: string },
  says = 'a command or file approval, which is a person’s to give',
): PersonsDecision {
  const request = {
    ...routed({ escalatedAt: null, ...over }),
    went: {
      is: 'the-person-the-channel-left-it-with',
      to: 'a-person',
      because: 'a-permission-decision',
    },
  } as const satisfies RequestOnlyAPersonCanSettle
  const reading = decisionReading(request.askedBy, NAME)
  return {
    request,
    reading,
    sentence: readingSentence(reading),
    says,
    work: [],
  }
}

/**
 * ⚑ **453 · the ordinary walk around a fixture list** — `PersonsQueue.supply` takes a `LedgerWalk`
 * per population now, and every case in this file means *a walk that opened a ledger and dropped
 * nothing*. ⛔ `null` stays `null`: it is *this read has never answered*, which is a different fact
 * and the one `partial` is drawn from.
 */
function walked<Row>(
  rows: readonly Row[] | null,
  walk: LedgerWalkKind = 'every-conversation-that-routed',
): LedgerWalk<Row> | null {
  return rows === null ? null : { rows, walk, ledgers: Math.max(rows.length, 1), rowsUnread: 0 }
}

/**
 * ⚠️ **One stub for the whole file, installed before anything mounts.** `useAgentStore` memoises
 * the bridge at first call and is a module singleton, so a per-test stub is captured by the first
 * test and ignored by every later one — `a-stop-a-modal-cannot-cover.dom.test.ts`'s note, and the
 * reason the panel this file opens on top of is a REAL one from that file's census rather than a
 * placeholder div that would prove nothing about paint order.
 */
;(window as unknown as { api?: unknown }).api = {
  runtime: {
    agentIdentities: async () => identities(),
    setExternalMcpServers: async () => identities().identities[0],
  },
}

/**
 * 🔴 **One live attention row, as `attention.ts` projects it** (434) — what makes a queue row
 * answerable where it stands.
 *
 * ⚠️ **Only the fields this surface reads are meaningful**; the rest are the projection's own
 * shape, filled so the object is the real type and not a cast.
 */
export function live(
  key: string,
  over: {
    sent?: boolean
    refused?: string
    withhold?: boolean
  } = {},
): AttentionRequest {
  const [sessionId = '', requestId = ''] = key.split(':')
  const event = permissionEvent(requestId)
  return permissionOnQueue(
    sessionId,
    over.withhold
      ? {
          ...event,
          scope: {
            ...event.scope,
            availableDecisions: ['deny', 'cancel'],
            noPositiveBecause: 'could-not-describe-the-grant',
          },
        }
      : event,
    { sent: over.sent ?? false, refused: over.refused ?? null },
  )
}

/** ⚑ **The map `RuntimeScreen` builds from `needsYou`**, for one key. */
export function answerable(
  key: string,
  over: Parameters<typeof live>[1] = {},
): Map<string, AttentionRequest> {
  return new Map([[key, live(key, over)]])
}

/** Hand the module a world, the way `RuntimeScreen` does. */
export function supply(
  questions: readonly PersonsQuestion[] | null,
  world: Partial<{
    held: Set<string>
    answerable: Map<string, AttentionRequest>
    now: number
    decisions: readonly PersonsDecision[] | null
    lastLookAnswered: { questions: boolean; decisions: boolean }
    /** ⚑ **468 · keys this window has already answered** — `PersonsQueueWorld.answeredFromHere`. */
    answeredFromHere: ReadonlySet<string>
    /** ⚑ **453 · every look walked NOTHING** — `NULL_SESSION_STORE`'s own answer. */
    noLedger: boolean
    /** ⚑ **453 · ledger rows the questions walk could not read.** */
    rowsUnread: number
  }> = {},
): void {
  const shape = <Row>(
    rows: readonly Row[] | null,
    walk: LedgerWalkKind = 'every-conversation-that-routed',
    rowsUnread = 0,
  ): LedgerWalk<Row> | null =>
    world.noLedger === true
      ? { rows: [], walk: 'no-ledger', ledgers: 0, rowsUnread: 0 }
      : rows === null
        ? null
        : { ...walked(rows, walk)!, rowsUnread }
  queue.supply(
    shape(questions, 'every-conversation-that-routed', world.rowsUnread ?? 0),
    // ⚠️ **Defaulted to EMPTY and never to `null`.** `null` from every read is `null` for the
    // whole view (403), so a helper that defaulted another population to *not asked yet* would
    // make every one of `401`'s tests assert on a queue that never renders.
    shape(world.decisions === undefined ? [] : world.decisions),
    {
      held: world.held ?? new Set<string>(),
      answerable: world.answerable ?? new Map<string, AttentionRequest>(),
      now: world.now ?? NOW + 120_000,
      lastLookAnswered: world.lastLookAnswered ?? { questions: true, decisions: true },
      answeredFromHere: world.answeredFromHere ?? new Set<string>(),
    },
    {
      travel: (row) => travelled.push(row),
      settle: (row, decision) => settled.push({ row, decision }),
      takeOver: (row) => takenOver.push(row),
      open: () => {},
    },
  )
}

/**
 * ⚠️ **A 10px box.** `OverlayHost` is `position: fixed`, so a wide host div would silently supply
 * the width the VIEWPORT is supposed to — and the whole question here is which layer is on top at
 * a real coordinate.
 */
const Layer = defineComponent({
  name: 'OverlayUnderTest',
  props: { open: { type: Function as PropType<() => unknown>, required: true } },
  emits: ['close'],
  setup:
    (props, { emit }) =>
    () =>
      h(
        OverlayHost,
        { label: 'A sheet', onClose: () => emit('close') },
        { default: () => [props.open()] },
      ),
})

async function overlayOf(
  open: () => unknown,
  width = 1180,
  height = 808,
  onClose?: () => void,
): Promise<Mounted> {
  await page.viewport(width, height)
  const m = mount(Layer, { open, onClose }, { width: 10, height: 10 })
  await new Promise((resolve) => setTimeout(resolve, 0))
  await nextTick()
  const toggle = m.all('persons-queue-toggle')[0]
  if (toggle) {
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    toggle.click()
    await nextTick()
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
  }
  return m
}

export async function overlay(width = 1180, height = 808, onClose?: () => void): Promise<Mounted> {
  return overlayOf(
    () => h(CapabilitiesSheet, { profileSlug: 'pm', runsOn: 'codex' }),
    width,
    height,
    onClose,
  )
}

/** `390`'s own question, unchanged: is the thing I am pointing at the thing that gets the click. */
export function reachable(element: HTMLElement): boolean {
  const box = element.getBoundingClientRect()
  if (box.width === 0 || box.height === 0) return false
  const at = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)
  return at !== null && element.contains(at)
}

/** A real Tab, at the window, where `OverlayHost` listens. */
export function tab(shiftKey = false): void {
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey, bubbles: true }))
}

/** Open a row's more-options disclosure, where its category, provenance and broader answers are. */
export async function openMore(m: Mounted, key: string): Promise<void> {
  ;(m.q(`persons-queue-more-${key}`) as HTMLDetailsElement).open = true
  await nextTick()
}

export function setUp(): void {
  travelled = []
  settled = []
  takenOver = []
  supply(ONE)
}

export async function cleanUp(): Promise<void> {
  unmountAll()
  queue.forget()
  localStorage.removeItem('brobot2.waitingOnYou.order')
  await page.viewport(ORIGINAL.width, ORIGINAL.height)
}
