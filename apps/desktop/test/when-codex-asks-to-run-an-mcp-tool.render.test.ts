import { asItIsSent } from '../src/renderer/src/lib/text-as-it-is-sent'
import { holdTheCatalogue } from './lib/answered-catalogue'
import { permissionAnswers } from './helpers/rendered-markup.render.fixture'
import type { TranscriptEvent } from '../src/shared/conversation-events'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import type { PermissionOutcome } from '@brobot2/runtime'
import { answerFor } from '../src/renderer/src/lib/attention'
import { type PermissionItem } from '../src/renderer/src/lib/transcript'
import { whatThisAnswerDoes } from '../src/renderer/src/lib/user-input-offer'
import {
  captureTheCards,
  SERVER,
  TOOL,
  SAID,
  TITLE,
  BODY,
  PARAMS,
  codexAsks,
  captured,
  composedToolCard,
  composedServerCard,
  recordOf,
  wiredItem,
  cardItem,
  without,
  card,
  shown,
  decode,
  words,
  textsOf,
  at,
  wordOn,
  buttonsOf,
  withoutR95,
  R81_WORDS,
  homeRow,
  recordHolding,
  renderHome,
} from './when-codex-asks-to-run-an-mcp-tool.render.fixture'

/**
 * When Codex asks to run an MCP tool, the person sees which server and tool it is and what it is
 * given, and can allow it once, for this conversation, or always. The cards are what main's own host
 * sends over a scripted Codex (`when-codex-asks-to-run-an-mcp-tool.render.fixture.ts`); where a
 * control removes a field, it goes through the same wire and the same fold.
 *
 * Server-rendered, so each absence stands beside a reading the same markup does hold. What is drawn
 * at the transcript's width is `test/dom/when-codex-asks-to-run-an-mcp-tool.dom.test.ts`.
 */

beforeAll(async () => {
  holdTheCatalogue()
  await captureTheCards()
})

// ─────────────────────────────────────────────────────────────────────────────────────────────
// §0 · the wire
// ─────────────────────────────────────────────────────────────────────────────────────────────

/** As {@link textsOf} reads a text: its lines in one. */
const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim()
const THE_CALL = oneLine(asItIsSent(`${TOOL} ${JSON.stringify(PARAMS)}`, TOOL))

/** What the conversation's grant for Codex's one tool says it covers. */
const THE_GRANT = `In this conversation, every time without asking: ${SAID}.`

describe('§0 · what main’s host sends — the premise every section below stands on', () => {
  it('⚑ Codex’s approval reaches the window as a card that carries the call, and the DOM suite’s composers build that same card', () => {
    const { card: sent } = captured.asks
    expect(sent.mcpToolCall).toEqual({
      server: SERVER,
      tool: TOOL,
      parameters: [
        { name: 'repo', value: 'demo-org/notes-app' },
        { name: 'title', value: TITLE },
        { name: 'body', value: BODY },
      ],
      listsTheWholeCall: true,
    })
    // ⚑ 736 · R95 — Codex offered `always`, so the card's offer carries *Always allow* too.
    expect(sent.scope.availableDecisions).toEqual([
      'allow',
      'allow_all_for_session',
      'allow_always',
      'deny',
      'cancel',
    ])
    // 🔴 736 · R97 — every elicitation card's Cancel stops nothing, Codex's own approval's too.
    // ⛔ On `main`: the R80 card carried no marker (its Cancel also sent `turn/interrupt`, R74).
    expect(sent.cancelStopsNothing).toBe(true)
    // ⚑ 736 · R94 — what each standing button installs, and the file an *Always allow* is kept in.
    const listedAs = `mcp__${SERVER}__${TOOL}`
    expect(sent.scope.grants).toEqual({
      allow_all_for_session: [{ kind: 'tool', tool: TOOL, server: SERVER, listedAs, said: SAID }],
      allow_always: [{ kind: 'tool', tool: TOOL, server: SERVER, listedAs, said: SAID }],
      alwaysFile: join(captured.asks.home, 'brobot-kept-tool-approvals.json'),
      alwaysFor: 'this-agent',
    })
    // The host also names the call that waits.
    expect(sent).toEqual({
      ...composedToolCard(codexAsks(), sent.id, captured.asks.home),
      toolCallId: 'call_1',
    })
    // ⚑ The cards Codex offered no `session`, and one whose parameters could not all be listed.
    // ⚑ 736 · R95 — offered only `always`, the offer carries *Always allow* and no conversation grant.
    expect(captured.asksOnce.card.scope.availableDecisions).toEqual([
      'allow',
      'allow_always',
      'deny',
      'cancel',
    ])
    expect(captured.asksOnce.card).toEqual({
      ...composedToolCard(codexAsks(PARAMS, ['always']), 'number:60', captured.asksOnce.home),
      toolCallId: 'call_1',
    })
    expect(captured.asksTooMuch.card.mcpToolCall?.listsTheWholeCall).toBeUndefined()
    expect(captured.asksTooMuch.card.mcpToolCall?.parameters).toEqual([
      { name: 'repo', value: 'demo-org/notes-app' },
    ])
  })

  it('a value of several lines reaches the card as it is sent, and is drawn with its lines', async () => {
    const body = captured.asks.card.mcpToolCall?.parameters.find((one) => one.name === 'body')
    expect(BODY).toContain('\n')
    expect(body?.value).toBe(BODY)
    const html = decode(shown(await card(cardItem(captured.asks))))
    expect(html).toContain(BODY)
  })

  it('🔴 736 · R97 — a server’s own card carries R81’s marker whether or not its frame named a turn — both as the composers build them', () => {
    // ⛔ On `main`: only the card whose frame named NO turn carried it; the named-turn card's Cancel
    // also asked that turn to stop (R74).
    expect(captured.serverNoTurn.card.cancelStopsNothing).toBe(true)
    expect(captured.serverNoTurn.card).toEqual(composedServerCard('number:50'))
    expect(captured.serverItsTurn.card.cancelStopsNothing).toBe(true)
    expect(captured.serverItsTurn.card).toEqual(composedServerCard('number:51'))
    // ⚑ Neither is Codex asking: no `mcpToolCall` on a server's own card.
    expect(captured.serverNoTurn.card.mcpToolCall).toBeUndefined()
  })
})

// ─────────────────────────────────────────────────────────────────────────────────────────────
// §1 · R80 — the card
// ─────────────────────────────────────────────────────────────────────────────────────────────

describe('§1 · R80 — the card Codex raises before an MCP tool runs', () => {
  it('says who wants what, the tool and every parameter, and keeps the whole call under Details', async () => {
    const html = await card(cardItem(captured.asks), { ownAgent: 'Ada' })
    expect(textsOf(html, 'permission-wants')).toEqual([`Ada wants to use a tool: ${SAID}`])
    // The title names the tool; what the server calls it stands under Details.
    expect(textsOf(html, 'permission-mcp-tool')).toEqual([])
    expect(textsOf(html, 'permission-own-tool')).toEqual([TOOL])
    expect(textsOf(html, 'permission-mcp-parameter-name')).toEqual(['repo', 'title'])
    expect(textsOf(html, 'permission-mcp-parameter-value')).toEqual(['demo-org/notes-app', TITLE])
    // The one long parameter is what the person reads right above the answers, under its name.
    expect(textsOf(html, 'permission-text-name')).toEqual(['body'])
    expect(textsOf(html, 'permission-detail')).toEqual([oneLine(BODY)])
    expect(textsOf(html, 'permission-whole-call')).toEqual([THE_CALL])
    expect(at(html, 'permission-mcp-call')).toBeLessThan(at(html, 'permission-detail'))
    expect(at(html, 'permission-detail')).toBeLessThan(at(html, 'permission-allow'))
    expect(at(html, 'permission-allow')).toBeLessThan(at(html, 'permission-whole-call'))
  })

  it('offers its answers in one row, the conversation’s grant before the kept one', async () => {
    const html = await card(cardItem(captured.asks), { provider: 'codex' })
    expect(permissionAnswers(html).map((one) => [one.outcome, one.word, one.says])).toEqual([
      ['allow', 'Approve', 'This once.'],
      ['allow_all_for_session', 'Allow for this conversation', THE_GRANT],
      [
        'allow_always',
        'Always allow',
        `From now on for this agent, every time without asking: ${SAID}.`,
      ],
      ['deny', 'Deny', 'Not this time.'],
      ['cancel', 'Cancel request', R81_WORDS],
    ])
    expect(textsOf(html, 'permission-persistence')).toEqual(['always'])
    // Only Always allow itself, and the summary of the offer, say "always".
    expect(words(withoutR95(html))).not.toMatch(/always/i)
  })

  it('🔴 the grant says what it covers — that tool on that server, for this conversation — and never *command*', async () => {
    const html = await card(cardItem(captured.asks), { provider: 'codex' })
    const [says] = textsOf(html, 'permission-does-allow_all_for_session')
    expect(says).toBe(THE_GRANT)
    expect(says).not.toContain('command')
    // Only of this tool, never that others are asked about: Codex runs a tool its server marks
    // read-only, or harmless and closed, with no question.
    expect(says).not.toMatch(/\bother|\brest\b|\basks\b/i)
  })

  it('the same card without `mcpToolCall` has the same answers, in the plain card’s words', async () => {
    const plain = without(without(captured.asks.card, 'mcpToolCall'), 'toolSaid')
    const html = await card(wiredItem(plain), {
      provider: 'codex',
    })
    expect(at(html, 'permission-mcp-call')).toBe(-1)
    // Nothing sure can be said of it, so it keeps the provider's own words.
    expect(textsOf(html, 'permission-wants')).toEqual(['Frozen until you answer'])
    const mcp = await card(cardItem(captured.asks), { provider: 'codex' })
    expect([...buttonsOf(html)].sort()).toEqual([...buttonsOf(mcp)].sort())
    expect(wordOn(html, 'allow_all_for_session')).toBe('⚠ Allow all for this conversation')
    expect(textsOf(html, 'permission-does-allow_all_for_session')).toEqual([
      `${THE_GRANT} After a longer pause it asks again.`,
    ])
  })

  it('🔴 739 review · the plain card’s wholesale grant says what it does, for this conversation, never *always*', async () => {
    const html = await card(wiredItem(without(captured.asks.card, 'mcpToolCall')), {
      provider: 'codex',
    })
    // ⛔ What `main` draws: *Always allow create_issue this session*, beside a card whose offer
    // carries R95's *Always allow* — the grant that is KEPT (findings 6, 12, 30).
    expect(wordOn(html, 'allow_all_for_session')).toBe('⚠ Allow all for this conversation')
    expect(wordOn(html, 'allow_all_for_session')).not.toMatch(/always/i)
    // ⚑ …so the one word that says *Always* on the card is R95's.
    expect(
      buttonsOf(html)
        .map((outcome) => wordOn(html, outcome as PermissionOutcome) ?? '')
        .filter((word) => /always/i.test(word)),
    ).toEqual(['Always allow'])
  })

  /**
   * 🔴 **739 review (finding 20) — the card Codex offered only `always`, pinned whole.** This was the
   * control below, reading the row with *Always allow* filtered out — so nothing pinned what this
   * card draws. ⚑ It draws R95's button, and `main` does not, so it is a subject.
   */
  it('🔴 a card Codex offered only `always` draws exactly *Allow once* · *Always allow* · *Deny* · *Cancel request*', async () => {
    const html = await card(cardItem(captured.asksOnce), { provider: 'codex' })
    // ⛔ What `main` draws: *Allow once* · *Deny* · *Cancel request*.
    expect(buttonsOf(html)).toEqual(['allow', 'allow_always', 'deny', 'cancel'])
    expect(
      (['allow', 'allow_always', 'deny', 'cancel'] as const).map((one) => wordOn(html, one)),
    ).toEqual(['Approve', 'Always allow', 'Deny', 'Cancel request'])
  })

  it('⚑ THE CONTROL — a card Codex offered no `session` (only `always`) has no wide grant and no *Allow for this conversation*', async () => {
    const html = await card(cardItem(captured.asksOnce), { provider: 'codex' })
    // ⚑ 739 review · re-aimed, not filtered — this control's point is the WIDE grant; the row
    // itself is pinned whole by the subject above. Its ends are the same on both trees.
    expect(buttonsOf(html)).not.toContain('allow_all_for_session')
    expect(buttonsOf(html)[0]).toBe('allow')
    expect(buttonsOf(html).slice(-2)).toEqual(['deny', 'cancel'])
    expect(words(html)).not.toContain('Allow for this conversation')
    // ⚑ …on a card that draws its offer.
    expect(wordOn(html, 'deny')).toBe('Deny')
  })

  it.each([
    ['nothing', []],
    ['only some of it', [{ name: 'repo', value: 'demo-org/notes-app' }]],
  ])('shows the whole call above the answers where %s is listed', async (_, parameters) => {
    const call = { ...captured.asks.card.mcpToolCall!, listsTheWholeCall: undefined }
    const html = await card(
      wiredItem({ ...captured.asks.card, mcpToolCall: { ...call, parameters } }),
    )
    expect(textsOf(html, 'permission-detail')).toEqual([THE_CALL])
    expect(at(html, 'permission-detail')).toBeLessThan(at(html, 'permission-allow'))
    expect(at(html, 'permission-whole-call')).toBe(-1)
  })

  it('many short parameters are one text, so what doesn’t fit is counted', async () => {
    const parameters = Array.from({ length: 12 }, (_, n) => ({ name: `p${n}`, value: `v${n}` }))
    const html = await card(
      wiredItem({
        ...captured.asks.card,
        mcpToolCall: { ...captured.asks.card.mcpToolCall!, parameters },
      }),
    )
    expect(textsOf(html, 'permission-mcp-parameter-name')).toEqual([])
    expect(at(html, 'permission-detail')).toBeGreaterThan(-1)
  })

  it('a parameter too long to list leaves the call above the answers, and says it is cut', async () => {
    const tooMuch = captured.asksTooMuch.card
    // The premise, off the host: that parameter made the call too long to hold.
    expect(tooMuch.detailOmitted, 'the host did not bound this call').toBeGreaterThan(0)
    const html = await card(cardItem(captured.asksTooMuch))
    expect(textsOf(html, 'permission-mcp-parameter-name')).toEqual([])
    expect(textsOf(html, 'permission-detail')[0]).toContain(`${TOOL} {"repo":`)
    expect(textsOf(html, 'permission-detail-omitted')[0]).toContain('more characters not shown')
    // With one empty parameter left out of the list, the call is whole.
    const one = await card(cardItem(captured.asksOneUnlisted))
    expect(textsOf(one, 'permission-detail')[0]).toContain('"note":')
    expect(at(one, 'permission-detail-omitted')).toBe(-1)
  })

  it("🔴 a tool name the adapter could not clean (`''`) draws no empty tool row — the server is still named", async () => {
    const call = captured.asks.card.mcpToolCall!
    const html = await card(
      wiredItem({ ...without(captured.asks.card, 'toolSaid'), mcpToolCall: { ...call, tool: '' } }),
      {
        provider: 'codex',
      },
    )
    expect(textsOf(html, 'permission-wants')[0]).toContain(SERVER)
    expect(at(html, 'permission-mcp-tool')).toBe(-1)
    // 🔴 **730 review — and every sentence that names the tool says *this tool*, never a gap**.
    const event = {
      ...without(captured.asks.card, 'toolSaid'),
      mcpToolCall: { ...call, tool: '' },
      scope: {
        ...captured.asks.card.scope,
        grants: { allow_all_for_session: [{ kind: 'tool' as const, tool: '', server: SERVER }] },
      },
    }
    const [says] = textsOf(
      await card(wiredItem(event), { provider: 'codex' }),
      'permission-does-allow_all_for_session',
    )
    expect(says).toBe(`In this conversation: every call to this tool on ${SERVER}.`)
    const wide = homeRow(recordHolding(captured.asks.meta, event)).decisions[1]!
    expect(whatThisAnswerDoes(wide)).toBe(says)
  })

  it('🔴 pressed wide, the settled card reads *Allowed for this conversation* — never *Always allowed this session*', async () => {
    const item = cardItem(captured.pressedWide)
    // ⚑ The premise, off main's own host: the press was recorded as the tool's grant.
    expect(item.outcome).toBe('allow_all_for_session')
    const html = await card(item, { provider: 'codex' })
    // ⛔ What `main` draws.
    expect(textsOf(html, 'permission-verdict')).not.toEqual(['Always allowed this session'])
    expect(textsOf(html, 'permission-verdict')).toEqual(['Allowed for this conversation'])
    expect(decode(shown(html))).not.toMatch(/always/i)
  })

  /** ⚑ The captured card without the marker, settled by the wholesale grant — one field over. */
  const plainPressedWide = (): PermissionItem => {
    const decided: TranscriptEvent = {
      type: 'user_decision',
      requestId: captured.asks.card.id,
      outcome: 'allow_all_for_session',
      by: { who: 'a-person' },
    }
    return wiredItem(without(captured.asks.card, 'mcpToolCall'), decided)
  }

  it('🔴 739 review · the plain card’s wholesale grant reads back what it covers — never *Always allowed this session*', async () => {
    const html = await card(plainPressedWide(), { provider: 'codex' })
    // ⛔ What `main` draws: *Always allowed this session*.
    expect(textsOf(html, 'permission-verdict')).toEqual([`Allowed for this conversation: ${SAID}`])
    expect(textsOf(html, 'permission-verdict')[0]).not.toMatch(/always/i)
  })
})

// ─────────────────────────────────────────────────────────────────────────────────────────────
// §2 · R80 — Home
// ─────────────────────────────────────────────────────────────────────────────────────────────

describe('§2 · R80 — Home’s row for the same request', () => {
  it('offers the card’s own answers, in the card’s words', async () => {
    const row = homeRow(recordOf(captured.asks))
    const html = await renderHome(row)
    const drawn = permissionAnswers(html)
    expect(row.decisions.map((one) => one.label)).toEqual(drawn.map((one) => one.word))
    expect(row.decisions.map(whatThisAnswerDoes)).toEqual(drawn.map((one) => one.says))
    expect(drawn.map((one) => one.word)).toEqual([
      'Approve',
      'Allow for this conversation',
      'Always allow',
      'Deny',
      'Cancel request',
    ])
    const wide = row.decisions[1]!
    expect(answerFor(wide)).toEqual({ permission: { outcome: 'allow_all_for_session' } })
    expect(words(withoutR95(html))).not.toMatch(/always/i)
  })

  it('names the wholesale grant in the plain card’s words on a plain row', () => {
    const row = homeRow(
      recordHolding(captured.asks.meta, without(captured.asks.card, 'mcpToolCall')),
    )
    expect(row.decisions[4]).toMatchObject({
      label: '⚠ Allow all for this conversation',
      does: `${THE_GRANT} After a longer pause it asks again.`,
    })
  })
})
