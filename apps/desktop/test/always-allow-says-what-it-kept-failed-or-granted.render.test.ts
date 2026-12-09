import { permissionAnswers } from './helpers/rendered-markup.render.fixture'
import type { TranscriptEvent } from '../src/shared/conversation-events'
import { beforeAll, describe, expect, it } from 'vitest'
import type { PermissionOutcome } from '@brobot2/runtime'
import { toWireEvent } from '../src/main/runtime/event-wire'
import * as since739 from '../src/renderer/src/lib/permission-offer'
import {
  acceptEvent,
  createSessionRecord,
  type SessionRecord,
} from '../src/renderer/src/lib/session-record'
import { markAnswerRefused, type PermissionItem } from '../src/renderer/src/lib/transcript'
import {
  captureTheCards,
  AT,
  PREFIX,
  type PermissionRequest,
  captured,
  keptFileOf,
  MAKE_BUILD_GRANTS,
  MAKE_BUILD_OFFER,
  claudeCard,
  recordOf,
  cardItem,
  wiredItem,
  without,
  homeRow,
  card,
  renderHome,
  words,
  textsOf,
  count,
  wordOn,
  buttonsOf,
  alwaysWordsOn,
  expanded,
  mcpKept,
} from './always-allow.render.fixture'

/**
 * *Always allow* after the press: a keep that failed is said on its row, a settled card says what was
 * granted and for how long, its expanded view shows the kept grant only for *Always allow*, and a
 * card offering both grants says *Always* once. The shared fixture is
 * `always-allow.render.fixture.ts`.
 */

beforeAll(captureTheCards)

// ─────────────────────────────────────────────────────────────────────────────────────────────
// §4 · Home's refusal — `736` F-6
// ─────────────────────────────────────────────────────────────────────────────────────────────

describe('§4 · `736` F-6 — a keep that failed is said on the row it was pressed from', () => {
  // 🔴 743 · re-aimed — the conversation's grant follows the row here too (`739` F-1, ruled).
  /** ⚑ The conversation after the host refused the press — marked as the store marks it (`noteAnswer`). */
  function refusedWith(reason: string): SessionRecord {
    const one = captured.keepRefused
    const record = recordOf(one)
    markAnswerRefused(record.transcript, one.card.id, reason)
    if (record.control !== record.transcript) markAnswerRefused(record.control, one.card.id, reason)
    return record
  }

  const theHostsReason = (): string => {
    const { ack } = captured.keepRefused
    if (ack?.outcome !== 'refused') throw new Error('the host took the answer')
    return ack.reason
  }

  it('🔴 Home draws the host’s own reason, verbatim, on the row that is still waiting — its buttons back beside it', async () => {
    const reason = theHostsReason()
    const row = homeRow(refusedWith(reason))
    expect(row.refused).toBe(reason)
    const html = await renderHome(row)
    // ⛔ What `main` draws: the buttons back, and nothing said.
    expect(textsOf(html, 'permission-refused')).toEqual([reason])
    expect(permissionAnswers(html).map((one) => one.word)).toEqual([
      'Allow once',
      'Always allow',
      'Deny',
      'Cancel request',
      'Allow for this conversation',
    ])
  })

  it('⚑ THE CONTROL — the card drew the same reason already; a row nobody refused draws none', async () => {
    const reason = theHostsReason()
    const refused = refusedWith(reason).transcript.items.find((each) => each.kind === 'permission')
    if (refused?.kind !== 'permission') throw new Error('no card')
    expect(textsOf(await card(refused), 'permission-refused')).toEqual([reason])
    // ⚑ One fact over: the same row, no refusal on it.
    const row = homeRow(recordOf(captured.asks))
    expect(row.refused).toBeNull()
    const html = await renderHome(row)
    expect(count(html, 'permission-refused')).toBe(0)
    expect(permissionAnswers(html).map((one) => one.word)[0]).toBe('Allow once')
  })
})

// ─────────────────────────────────────────────────────────────────────────────────────────────
// §5 · the read-back — `737` F-5
// ─────────────────────────────────────────────────────────────────────────────────────────────

describe('§5 · `737` F-5 — what a settled card says was granted, and for how long', () => {
  it('🔴 Codex’s MCP card answered *Allow once* reads back *Allowed once* — never *Approved*', async () => {
    const item = cardItem(captured.pressedOnce)
    // ⚑ The premise, off main's own host: the press was recorded as `allow`.
    expect(item.outcome).toBe('allow')
    const html = await card(item)
    // ⛔ What `main` draws: *Approved*, a word no button on this card says.
    expect(textsOf(html, 'permission-verdict')).not.toEqual(['Approved'])
    expect(textsOf(html, 'permission-verdict')).toEqual(['Allowed once'])
    expect(textsOf(html, 'permission-verdict')).toEqual([since739.ALLOWED_ONCE])
  })

  it('⚑ THE CONTROL — the plain card reads *Approved*, a server’s card *Allowed*, and an *Always allow* its own verdict', async () => {
    const decided = (requestId: string, outcome: PermissionOutcome): TranscriptEvent => ({
      type: 'user_decision',
      requestId,
      outcome,
      by: { who: 'a-person' },
    })
    const sent = captured.pressedOnce.card
    // ⚑ One fact over: the same request without `mcpToolCall`, its button *Approve*.
    const plainCard = wiredItem('codex', without(sent, 'mcpToolCall'), decided(sent.id, 'allow'))
    expect(textsOf(await card(plainCard), 'permission-verdict')).toEqual(['Approved'])
    // ⚑ A server's own form, answered *Allow* off main's host (`737` review).
    const server = cardItem(captured.serverAllowed)
    expect(server.outcome).toBe('allow')
    expect(textsOf(await card(server), 'permission-verdict')).toEqual(['Allowed'])
    // ⚑ The MCP card answered *Always allow* — kept beyond this conversation, as it says.
    const kept = wiredItem('codex', sent, decided(sent.id, 'allow_always'))
    expect(textsOf(await card(kept), 'permission-verdict')).toEqual([
      'Always allowed, beyond this conversation',
    ])
  })
})

// ─────────────────────────────────────────────────────────────────────────────────────────────
// §6 · the settled card, expanded — review finding 11
// ─────────────────────────────────────────────────────────────────────────────────────────────

/**
 * 🔴 **739 review (finding 11) — a settled card's `kept grant` row only where *Always allow* was the
 * answer** (the pending card draws it whenever *Always allow* is offered, §1). The expanded body of an answered card is where a person goes *"to find out what they
 * agreed to"* (the verdict's own comment); a card answered *Allow once*, *Deny* or *Cancel*, or
 * settled by its turn's end, kept nothing — a row saying *"beyond this conversation, its grant
 * keeps: …"* there would say something was kept that never was.
 *
 * 🔴 **Round 2 (#2, #16) — and the proposal that POINTS at that row, on the same terms.** On a
 * Codex command card whose *Always allow* keeps its prefix rule, the proposal reads *"only Always
 * allow keeps a rule here, the one under “kept grant”"* — and round 1 hid that row on a settled card
 * answered anything else, leaving the pointer aimed at nothing. ⚑ Now the pointer is drawn only where
 * the row is (pending, or answered *Always allow*); a card answered *Approve*, *Deny* or *Cancel*
 * applied no rule, so its proposal reads as `main`'s — *proposed, not applied here*.
 */
describe('§6 · the settled card, expanded — the `kept grant` row only where *Always allow* was the answer', () => {
  const decidedOn = (card: PermissionRequest, outcome: PermissionOutcome): TranscriptEvent => ({
    type: 'user_decision',
    requestId: card.id,
    outcome,
    by: { who: 'a-person' },
  })
  const decided = (outcome: PermissionOutcome): TranscriptEvent =>
    decidedOn(captured.asks.card, outcome)
  /** ⚑ The proposal as `main` heads it — the words every settled card that kept nothing draws. */
  const notAppliedHere = `proposed, not applied here exec: ${PREFIX.join(' ')}`
  /** ⚑ The pointer at the `kept grant` row — drawn only where that row is. */
  const pointer = `exec: ${PREFIX.join(' ')} — only Always allow keeps a rule here, the one under “kept grant”`

  // ⚑ **THE PIN, green on `main` by construction** — `main` draws a `kept grant` row on no card at
  // all, so this absence cannot be RED there; it is the reading that kills the settled clause being
  // dropped (`keptSaid !== null` alone drew the row on every card here). ⚑ Beside a reading the same
  // markup holds: the body IS drawn (its one persistence row). ⚠️ It does not pin what that row
  // says — the offer's summary, not the answer — which is not this finding's subject.
  it('⚑ THE PIN — answered *Allow once* (off main’s own host), *Deny*, *Cancel*, or settled by its turn’s end: the expanded body is drawn, and NO `kept grant` row', async () => {
    const once = cardItem(captured.pressedOnce)
    // ⚑ The premise, off main's own host: the press was recorded as `allow`, on a card offering always.
    expect(once.outcome).toBe('allow')
    expect(once.request.scope.availableDecisions).toContain('allow_always')
    const settled: [string, PermissionItem][] = [
      ['Allow once', once],
      ['Deny', wiredItem('codex', captured.asks.card, decided('deny'))],
      ['Cancel', wiredItem('codex', captured.asks.card, decided('cancel'))],
      [
        'the turn’s end',
        wiredItem('codex', captured.asks.card, {
          type: 'turn',
          state: 'interrupted',
        } as TranscriptEvent),
      ],
    ]
    for (const [answer, item] of settled) {
      expect(item.outcome !== null || item.note !== null, `${answer} settled the card`).toBe(true)
      const html = await card(item, expanded)
      // ⚑ The body is drawn…
      expect(count(html, 'permission-persistence'), answer).toBe(1)
      // ⛔ …and nothing kept: no `kept grant` row, no sentence of it.
      expect(count(html, 'permission-always-keeps'), answer).toBe(0)
      expect(words(html), answer).not.toContain('its grant keeps')
    }
  })

  it('🔴 answered *Always allow*: the expanded body keeps the `kept grant` row — the rule and the file it was kept in', async () => {
    const item = wiredItem('codex', captured.asks.card, decided('allow_always'))
    expect(item.outcome).toBe('allow_always')
    const html = await card(item, expanded)
    // ⛔ What `main` draws: no `kept grant` row on any card.
    expect(textsOf(html, 'permission-always-keeps')).toEqual([mcpKept(keptFileOf(captured.asks))])
    expect(textsOf(html, 'permission-verdict')).toEqual([
      'Always allowed, beyond this conversation',
    ])
  })

  // ⚑ **THE PINS, green on `main` by construction** — `main` draws no pointer and no `kept grant` row
  // on any card, and heads every proposal *proposed, not applied here*; these are the readings that
  // kill the settled clause being dropped from the pointer (`keptRuleSaid` as `keepsARule` alone drew
  // *"… the one under “kept grant”"* over every card here, with no such row on it).
  it('⚑ THE PIN (round 2 #2) — a prefix-rule command card answered *Approve* (off main’s own host) or *Deny*, expanded: *proposed, not applied here*, no pointer, no `kept grant` row', async () => {
    const approved = cardItem(captured.acceptOrKeepApproved)
    // ⚑ The premise, off main's own host: *Approve* recorded, on a card whose Always allow keeps a rule.
    expect(approved.outcome).toBe('allow')
    expect(approved.request.scope.grants?.allow_always?.[0]?.kind).toBe('command-prefix')
    const settled: [string, PermissionItem][] = [
      ['Approve', approved],
      [
        'Deny',
        wiredItem(
          'codex',
          captured.acceptOrKeep.card,
          decidedOn(captured.acceptOrKeep.card, 'deny'),
        ),
      ],
    ]
    for (const [answer, item] of settled) {
      expect(item.outcome !== null, `${answer} settled the card`).toBe(true)
      const html = await card(item, expanded)
      // ⚑ The body is drawn, its proposal headed as one no answer here applied…
      expect(count(html, 'permission-persistence'), answer).toBe(1)
      expect(words(html), answer).toContain(notAppliedHere)
      // ⛔ …and nothing points at a row that is not there.
      expect(count(html, 'permission-proposed'), answer).toBe(0)
      expect(words(html), answer).not.toContain('the one under “kept grant”')
      expect(count(html, 'permission-always-keeps'), answer).toBe(0)
    }
  })

  it('⚑ THE PIN (round 2 #16) — the always-only command card answered *Deny* or *Cancel*, expanded: *proposed, not applied here*, no pointer, no `kept grant` row', async () => {
    const sent = captured.alwaysOnly.card
    for (const answer of ['deny', 'cancel'] as const) {
      const item = wiredItem('codex', sent, decidedOn(sent, answer))
      expect(item.outcome, answer).toBe(answer)
      const html = await card(item, expanded)
      expect(count(html, 'permission-persistence'), answer).toBe(1)
      expect(words(html), answer).toContain(notAppliedHere)
      expect(count(html, 'permission-proposed'), answer).toBe(0)
      expect(words(html), answer).not.toContain('the one under “kept grant”')
      expect(count(html, 'permission-always-keeps'), answer).toBe(0)
    }
  })

  it('🔴 the always-only command card answered *Always allow*, expanded: the pointer AND the `kept grant` row it points at', async () => {
    const one = captured.alwaysOnly
    const item = wiredItem('codex', one.card, decidedOn(one.card, 'allow_always'))
    expect(item.outcome).toBe('allow_always')
    const html = await card(item, expanded)
    // ⛔ What `main` draws: no `kept grant` row, and *proposed, not applied here* over the rule kept.
    expect(textsOf(html, 'permission-always-keeps')).toEqual([
      `beyond this conversation, its grant keeps: commands starting with ${PREFIX.join(' ')} — in ${keptFileOf(one)}`,
    ])
    expect(textsOf(html, 'permission-proposed')).toEqual([pointer])
    expect(words(html)).not.toContain('proposed, not applied here')
  })

  it('⚑ THE CONTROL — the settled *Allow once* card, expanded, draws its body (one persistence row, its verdict); folded, no body at all', async () => {
    const item = cardItem(captured.pressedOnce)
    const open = await card(item, expanded)
    expect(count(open, 'permission-persistence')).toBe(1)
    expect(textsOf(open, 'permission-verdict')).toHaveLength(1)
    // ⚑ One fact over — the same card folded — draws the verdict and no body.
    const folded = await card(item)
    expect(count(folded, 'permission-persistence')).toBe(0)
    expect(textsOf(folded, 'permission-verdict')).toEqual(textsOf(open, 'permission-verdict'))
  })
})

// ─────────────────────────────────────────────────────────────────────────────────────────────
// §7 · the two grants on one card — review findings 6, 12 and 30
// ─────────────────────────────────────────────────────────────────────────────────────────────

/**
 * 🔴 **739 review (findings 6, 12, 30) — *Always* belongs to the grant that is KEPT.** Since R95
 * *Always allow* is the grant that outlives the conversation, and `740`'s measured `make build` card
 * offers it beside the wholesale grant (058), which ENDS with the conversation. ⛔ On `main` that
 * one said *"Always allow Bash this session"* and read back *"Always allowed this session"* — two
 * buttons, on one card, both starting *Always*, lasting opposite lengths of time. ⚑ It says what it
 * does now, in `ruleSaid`'s words for a whole-tool rule: *every Bash call*, for this
 * conversation — as R80 already made the MCP card's conversation grant say (730).
 */
describe('§7 · a card offering the wholesale grant AND *Always allow* says *Always* once — of the kept one', () => {
  const makeBuild = (...more: TranscriptEvent[]): PermissionItem =>
    wiredItem('claude', claudeCard('make build', MAKE_BUILD_OFFER, MAKE_BUILD_GRANTS), ...more)

  it('🔴 the card: ONE button says *Always* — *Always allow* — and the wholesale grant reads *Allow every Bash call for this conversation*', async () => {
    const html = await card(makeBuild(), { provider: 'claude' })
    // ⚑ The premise: both grants are drawn, the wholesale one apart.
    expect(buttonsOf(html)).toContain('allow_always')
    expect(buttonsOf(html)).toContain('allow_all_for_session')
    // ⛔ What `main` draws: *Always allow Bash this session*, and no *Always allow* in the row.
    expect(alwaysWordsOn(html)).toEqual(['Always allow'])
    expect(wordOn(html, 'allow_always')).toBe('Always allow')
    expect(wordOn(html, 'allow_all_for_session')).toBe(
      'Allow every Bash call for this conversation',
    )
  })

  it('🔴 pressed, the wholesale grant reads back *Allowed every Bash call for this conversation* — never *always*', async () => {
    const decided: TranscriptEvent = {
      type: 'user_decision',
      requestId: 'req_1',
      outcome: 'allow_all_for_session',
      by: { who: 'a-person' },
    }
    const html = await card(makeBuild(decided), { provider: 'claude' })
    // ⛔ What `main` draws: *Always allowed this session*.
    expect(textsOf(html, 'permission-verdict')).toEqual([
      'Allowed every Bash call for this conversation',
    ])
    expect(textsOf(html, 'permission-verdict')[0]).not.toMatch(/always/i)
  })

  it('🔴 Home: its row says *Always* once — *Always allow* — and offers the wholesale grant in the card’s words', async () => {
    const record = createSessionRecord('sess_make')
    record.meta = { ...captured.asks.meta, sessionId: 'sess_make', provider: 'claude' }
    record.phase = 'open'
    acceptEvent(record, {
      sessionId: 'sess_make',
      ordinal: 0,
      at: AT,
      event: toWireEvent(
        'claude',
        claudeCard('make build', MAKE_BUILD_OFFER, MAKE_BUILD_GRANTS),
      ) satisfies TranscriptEvent,
    })
    const row = homeRow(record)
    // ⛔ What `main` draws: *Allow* · *Allow for this conversation* · *Deny* · *Cancel*, under
    // *"Always allow Bash this session is not offered here …"*.
    expect(row.decisions.map((one) => one.label).filter((label) => /always/i.test(label))).toEqual([
      'Always allow',
    ])
    // 🔴 743 · re-aimed — since `739` F-1 was ruled the wholesale grant is on the row (it pinned the
    // sentence saying where it was), in the card's words, and neither its word nor its warning says
    // *always*.
    const wide = row.decisions.at(-1)!
    expect(wide.label).toBe('Allow every Bash call for this conversation')
    expect(wide.kind === 'permission' ? wide.warns : null).toMatch(
      /^⚠ Allows any Bash command for this conversation, without asking again\.$/,
    )
    expect(JSON.stringify(wide)).not.toMatch(/always/i)
  })
})
