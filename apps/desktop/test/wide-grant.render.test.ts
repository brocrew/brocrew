import { permissionAnswers } from './helpers/rendered-markup.render.fixture'
import type { TranscriptEvent } from '../src/shared/conversation-events'
import { describe, expect, it } from 'vitest'
import { createSSRApp, h } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { publishedOffer, type PermissionOutcome } from '@brobot2/runtime'

import AttentionQueue from '../src/renderer/src/components/AttentionQueue.vue'
import PermissionCard from '../src/renderer/src/components/PermissionCard.vue'
import { attentionQueue, type AttentionRequest } from '../src/renderer/src/lib/attention'
import { noPositiveSays } from '../src/renderer/src/lib/permission-offer'
import type { NoPositiveBecause } from '../src/renderer/src/lib/transcript'
import { createSessionRecord } from '../src/renderer/src/lib/session-record'
import { applyEvent } from '../src/renderer/src/lib/transcript'

/**
 * The wholesale session grant, as a user meets it (058).
 *
 * 031 refused an opaque tool any session grant, for a measured reason: approving `Bash — echo
 * ALPHA` for the session let `rm -f …` run afterwards with no card. That ruling is intact — the
 * NARROW grant is still refused — and 058 added the wide one in its place, which really does do the
 * thing 031 measured. The entire difference between that defect and this feature is that the user
 * asked for it in words that said what it was.
 *
 * ⚠️ **So the words are the safety property, not styling**, and that is what this file exists to
 * hold: the grant carries a warning sign, says its reach under its label, is never the default and
 * never wears the expected answer's style.
 */

const card = (
  availableDecisions: PermissionOutcome[],
  over: Record<string, unknown> = {},
  // ⚑ **487 · the adapter's own word for why nothing here can be allowed**, undefined on every
  // card that can be. Its own parameter rather than a member of `over`, which reaches the ITEM.
  noPositiveBecause?: NoPositiveBecause,
): Record<string, unknown> => ({
  item: {
    at: 1_700_000_000_000,
    outcome: null,
    note: null,
    request: {
      id: 'req_1',
      kind: 'command',
      action: 'Bash',
      detail: 'echo ALPHA',
      scope: {
        cwd: '/tmp/x',
        paths: [],
        networkHosts: [],
        persistence: 'session',
        amendments: [],
        availableDecisions,
        grants: { allow_all_for_session: [{ kind: 'tool', tool: 'Bash' }] },
        noPositiveBecause,
        underDisclosed: true,
      },
    },
    ...over,
  },
})

const render = (props: Record<string, unknown>): Promise<string> =>
  renderToString(createSSRApp({ render: () => h(PermissionCard as never, props) }))

const OPAQUE: PermissionOutcome[] = ['allow', 'allow_all_for_session', 'deny', 'cancel']
const DISCLOSED: PermissionOutcome[] = ['allow', 'allow_for_session', 'deny', 'cancel']

describe('the wholesale grant says what it covers (058)', () => {
  it('names the TOOL and says it covers any command, not this one', async () => {
    const html = await render(card(OPAQUE))
    // The tool comes from the request, not from a name written in the component, and nothing here
    // says *always*: this grant ends with the conversation.
    expect(
      permissionAnswers(html).find((one) => one.outcome === 'allow_all_for_session'),
    ).toMatchObject({
      word: '⚠ Allow all for this conversation',
      says: 'In this conversation: nearly any command. After a longer pause it asks again.',
    })
    expect(permissionAnswers(html).map((one) => one.word)).not.toContain('Always allow')
  })

  it('stands apart, after every other answer', async () => {
    const html = await render(card(OPAQUE))
    expect(permissionAnswers(html).map((one) => one.outcome)).toEqual([
      'allow',
      'deny',
      'cancel',
      'allow_all_for_session',
    ])
    expect(permissionAnswers(html).at(-1)!.attributes).toMatch(/class="[^"]*\bapart\b/)
  })

  it('is not styled as the expected answer — outlined, never the filled primary', async () => {
    const html = await render(card(OPAQUE))
    const button = permissionAnswers(html).find((one) => one.outcome === 'allow_all_for_session')
    const classes = /class="([^"]*)"/.exec(button!.attributes)![1]!.split(' ')
    expect(classes).toContain('approve-quiet')
    expect(classes, 'the wide grant must not wear the primary approve style').not.toContain(
      'approve',
    )
  })

  it('is absent from a card that was offered the narrow grant instead', async () => {
    // The complement. A fully-disclosed file tool gets `allow_for_session`, whose scope the card
    // really did state — and the wide button has no business on it.
    const html = await render(card(DISCLOSED))
    expect(html).toContain('data-cy="permission-allow_for_session"')
    expect(html).not.toContain('permission-allow_all_for_session')
  })

  it('reads back as what it GRANTED once answered, not as an ordinary session approval', async () => {
    // The settled line is where someone goes to find out what they agreed to. "Approved for
    // session" on both would make the two grants indistinguishable in the transcript — which is the
    // disclosure failure 031 was about, relocated to the record instead of the card.
    const html = await render(card(OPAQUE, { outcome: 'allow_all_for_session' }))
    // 🔴 **739 review · re-aimed** — it read back *"Always allowed this session"*; the point (058:
    // never the narrow grant's *Allowed for this conversation*) is kept, in the grant's own words now, and
    // without the *always* that since R95 means kept beyond the conversation.
    expect(html).toContain('Allowed for this conversation: nearly any command')
    expect(html).not.toContain('Always allowed')
    expect(html).not.toContain('>Allowed for this conversation<')
    // Still an approval by colour: it is one, and dressing it as a refusal would be its own lie.
    expect(html).toContain('data-outcome="approved"')
    // An answered card offers nothing — the button belongs to the question.
    expect(permissionAnswers(html)).toEqual([])
  })

  /**
   * 🔴 **487 · the card `483` found, answerable, and saying whose decision it was.**
   *
   * ⛔ **`482` and `483` both pinned this as a gap and left it open**, because *"what an EMPTY
   * offer should show a person is a ruling, not a refactor"*. The ruling is `483`'s repair 1, and
   * both halves of it are here: the two always-honoured refusals are ON the card, and the line
   * above them no longer says the provider offered nothing when the provider offered plenty.
   */
  it('🔴 the fail-closed card can be refused, and says BroBot withheld the rest (487)', async () => {
    // ⚑ **The offer is DERIVED from the product's own floor**, not typed out: if `publishedOffer`
    // ever stops keeping both refusals this fixture moves with it rather than pinning a memory.
    const withheld = await render(card(publishedOffer([]), {}, 'could-not-describe-the-grant'))
    // 🔴 Both refusals are drawn, and they are the ONLY controls — the positives stay withheld.
    expect(withheld).toContain('data-cy="permission-deny"')
    expect(withheld).toContain('data-cy="permission-cancel"')
    // ⚑ 736 · R95 — `allow_always` is a positive too, and withheld with the rest.
    for (const positive of [
      'allow',
      'allow_for_session',
      'allow_all_for_session',
      'allow_always',
    ] as const) {
      expect(withheld).not.toContain(`data-cy="permission-${positive}"`)
    }
    expect(withheld).not.toContain('class="wide-grant"')
    // ⛔ **The sentence, and who it names.** It attributes the withholding to this app and says
    // the refusals still work; it does not say the provider offered nothing, because it did not.
    expect(withheld).toContain('data-cy="permission-cannot-allow"')
    expect(withheld).toContain('data-why="could-not-describe-the-grant"')
    expect(withheld).toContain(noPositiveSays('could-not-describe-the-grant'))
    expect(withheld).not.toContain('The provider offered no decisions')
    // ⚠️ **And it does not name the shape it could not describe** — that is what withholding the
    // positives was for, and leaking it through the negative would undo it.
    expect(noPositiveSays('could-not-describe-the-grant')).not.toMatch(
      /fileSystem|network|profile|special|glob/i,
    )
  })

  it('says an event carrying NO answers at all arrived that way, and exposes no control', async () => {
    // The empty-offer line keys off the neutral `offered` projection. With the wide grant living
    // outside that projection, a card offering ONLY the wide grant must not show “no decisions”
    // above a perfectly good button.
    const empty = await render(card([]))
    expect(empty).not.toContain('The provider offered no decisions')
    // 🔴 **483 · pin the gap, not merely its explanation.** Nothing is drawn on this one, and
    // that is right: a surface may not invent a refusal against a gate it cannot see.
    const everyOutcome = {
      allow: true,
      allow_for_session: true,
      allow_all_for_session: true,
      // ⚑ 736 · R95
      allow_always: true,
      deny: true,
      cancel: true,
    } as const satisfies Readonly<Record<PermissionOutcome, true>>
    for (const outcome of Object.keys(everyOutcome)) {
      expect(empty).not.toContain(`data-cy="permission-${outcome}"`)
    }
    const actions =
      /<div class="[^"]*permission-actions"[^>]*>([\s\S]*?)<\/div>/.exec(empty)?.[1] ?? ''
    expect(actions).not.toContain('<button')
    expect(empty).not.toContain('class="wide-grant"')
    // ⛔ **The control, in BOTH readings** (`482`'s own rule): a card that CAN be allowed draws
    // neither sentence, so neither negative above is satisfied by a component that says nothing.
    const wideOnly = await render(card(['allow_all_for_session']))
    expect(wideOnly).not.toContain('data-cy="permission-cannot-allow"')
    expect(wideOnly).not.toContain('The provider offered no decisions')
  })
})

/**
 * 🔴 **The OTHER consumer of the same fact** (299 §1, from 297 finding 1).
 *
 * ⛔ **Everything above was true and the app still drew the wholesale grant as a peer button** — on
 * the Home overview, which reads the identical `scope.availableDecisions` through `attention.ts`.
 * The rule lived in `PermissionCard.vue` as a private `ORDER` array; there were two consumers and
 * only one was ever asked. The rows here come out of the real projection — a real fold of a real
 * event — because a hand-written `AttentionRequest` would assert the fixture rather than the code.
 */

const OVERVIEW_NOW = 1_700_000_100_000

function permissionEvent(
  availableDecisions: PermissionOutcome[],
  action = 'Bash',
): TranscriptEvent {
  return {
    type: 'permission_request',
    id: 'req_1',
    kind: 'command',
    action,
    detail: 'echo ALPHA',
    scope: {
      cwd: '/tmp/x',
      paths: [],
      networkHosts: [],
      persistence: 'session',
      amendments: [],
      availableDecisions,
      grants: { allow_all_for_session: [{ kind: 'tool', tool: action }] },
      underDisclosed: availableDecisions.includes('allow_all_for_session'),
    },
  } as TranscriptEvent
}

/** One row, projected exactly as Home projects it. */
function overviewRow(availableDecisions: PermissionOutcome[], action = 'Bash'): AttentionRequest {
  const record = createSessionRecord('sess_1')
  record.meta = {
    sessionId: 'sess_1',
    provider: 'claude',
    cwd: '/tmp/x',
    profileId: 'default',
  } as never
  record.phase = 'open'
  applyEvent(record.control, permissionEvent(availableDecisions, action), OVERVIEW_NOW - 60_000)
  const rows = attentionQueue([record], () => 'waiting: permission')
  expect(
    rows,
    'the projection produced no row — every assertion below would pass over it',
  ).toHaveLength(1)
  return rows[0]!
}

const renderOverview = (requests: AttentionRequest[]): Promise<string> =>
  renderToString(
    createSSRApp({ render: () => h(AttentionQueue as never, { requests, now: OVERVIEW_NOW }) }),
  )

describe('the overview draws the same rule (299 §1)', () => {
  it('🔴 the answers are the card’s own, in the card’s order and words', async () => {
    const row = overviewRow(OPAQUE)
    const words = ['Approve', 'Deny', 'Stop the agent', '⚠ Allow all for this conversation']
    expect(row.decisions.map((decision) => decision.label)).toEqual(words)
    const drawn = permissionAnswers(await renderOverview([row]))
    expect(drawn.map((one) => one.word)).toEqual(words)
    expect(drawn[3]).toMatchObject({
      outcome: 'allow_all_for_session',
      says: 'In this conversation: nearly any command. After a longer pause it asks again.',
    })
  })

  it('names the TOOL from the request, never a word written in the renderer', async () => {
    const row = overviewRow(OPAQUE, 'WebFetch')
    const wide = row.decisions[3]!
    expect(wide).toMatchObject({
      label: '⚠ Allow all for this conversation',
      does: 'In this conversation: reading any page on the web. After a longer pause it asks again.',
    })
    expect(JSON.stringify(wide)).not.toContain('Bash')
  })

  it('the complement: a disclosed card has no wholesale grant and says nothing about one', async () => {
    const row = overviewRow(DISCLOSED)
    // Positive first: the narrow grant IS a peer button here, and it is the second one.
    expect(row.decisions.map((decision) => decision.label)).toEqual([
      'Approve',
      'Allow for this conversation',
      'Deny',
      'Stop the agent',
    ])
    const html = await renderOverview([row])
    expect(html).toContain('Allow for this conversation')
    expect(html).not.toContain('Allow all')
  })

  it('⚠️ the row order is OURS, not the provider’s — a reshuffled offer draws the same row', async () => {
    // `availableDecisions` arrives in whatever order an adapter's filter produced. "Whatever the
    // adapter listed first" is not a fact about what a reader should press first, and the second
    // button meaning one thing on one card and another on the next is the whole finding.
    const row = overviewRow(['cancel', 'deny', 'allow_all_for_session', 'allow'])
    expect(row.decisions.map((decision) => decision.label)).toEqual([
      'Approve',
      'Deny',
      'Stop the agent',
      '⚠ Allow all for this conversation',
    ])
  })
})
