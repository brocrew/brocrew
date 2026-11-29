import { permissionAnswers } from './helpers/rendered-markup'
import type { TranscriptEvent } from '../src/shared/conversation-events'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import type { PermissionOutcome } from '@brobot2/runtime'
import { wordsForACard } from '../../../packages/runtime/src/words-on-a-card'
import { answerFor } from '../src/renderer/src/lib/attention'
import { wideGrantLabel } from '../src/renderer/src/lib/permission-offer'
import * as since730 from '../src/renderer/src/lib/permission-offer'
import { type PermissionItem } from '../src/renderer/src/lib/transcript'
import { whatThisAnswerDoes } from '../src/renderer/src/lib/user-input-offer'
import * as said730 from '../src/renderer/src/lib/user-input-offer'
import { ASKED_TO_STOP } from '../src/shared/how-work-stopped'
import { providerName } from '../src/shared/runtime-ipc'
import {
  captureTheCards,
  SERVER,
  TOOL,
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
  kindOf,
  plain,
  R81_WORDS,
  homeRow,
  recordHolding,
  renderHome,
} from './when-codex-asks-to-run-an-mcp-tool.render.fixture'

/**
 * # 🔴 730 · Draws 1 and 2 — when Codex asks to run an MCP tool, and a Cancel that stops nothing
 *
 * ⚑ **The two rulings, verbatim** (`730` §1):
 *
 *  - **R80** (`720` F-A) — *"When Codex asks to run an MCP tool, a person sees it. A card naming the
 *    server, the tool and the parameters, with Allow once, Allow for this conversation (when Codex
 *    offers `session`) and Deny. ⛔ Never *always*."*
 *  - **R81** (`720` F-B) — *"A card whose press cannot stop the turn does not say it will. Its line
 *    says only what the press does: the request is cancelled; the turn is not asked to stop."*
 *
 * | § | surface | 🔴 subject (RED on `main`) | ⚑ control, one fact over (green on both) |
 * |---|---|---|---|
 * | 0 | the wire | — | main's host sends both cards, and the composers the DOM suite builds from agree with it |
 * | 1 | the R80 card | who asks, the server, the tool, every parameter; *Allow once* · *Always allow* (R95, drawn since `739`) · *Deny* · *Cancel request* in the row, *Allow for this conversation* apart under its own warning; *always* said only by R95's own button and the offer's persistence (which summarises it), never by the conversation's grant; the kind is *MCP tool*; the settled verdict; the card Codex offered only `always` draws exactly *Allow once* · *Always allow* · *Deny* · *Cancel request*; the plain card's wholesale grant says *Allow every create_issue call for this conversation* and settles as *Allowed every create_issue call for this conversation* (`739` review) | the same card without `mcpToolCall` draws *Approve* and the tool's wholesale grant over the SAME buttons — only the words the marker gives move; a card Codex offered no `session` has no wide grant; the plain card's settled wholesale grant reads its own verdict, not the MCP card's |
 * | 2 | Home's row | *Allow once* · *Always allow* · *Deny* · *Cancel* · — since `743` (`739` F-1, ruled) — *Allow for this conversation*, under the card's own warning in R80's words, whole; the plain row offers the wholesale grant as *Allow every create_issue call for this conversation* | a plain command row keeps *Allow* and the plain warning (not the MCP one) |
 * | 3 | the R81 card | *Cancel request*, and {@link since730}'s line under it — never *the whole turn* | the same server card from a frame that NAMED its turn keeps *Cancel turn* and the whole-turn line |
 * | 4 | Home + the person's queue | the Cancel's line is R81's, and the marker never leaves the window | the named-turn card's Cancel line is the whole-turn one |
 * | 5 | the hop | `TranscriptView` hands the card its provider, so it says *Codex asks* | — |
 *
 * 🔴 **736 moved two of these rulings, and the rows above that pinned them are flipped in place**:
 * R95 withdrew R80's *"never always"* — the R80 card's OFFER also carries the Codex terminal's
 * *Always allow* (`allow_always`) where Codex offers `always` (drawn since `739`, below), and only
 * the CONVERSATION's grant is still never *always*; R97 put R81's marker on EVERY elicitation card, Codex's own approval and a server's card
 * whose frame named its turn included — so the controls that kept *Cancel turn* now remove the
 * marker from the captured card, the world of a row written before `736`.
 *
 * 🔴 **739 re-aimed six pins, in place** (`736` F-1: *"*Always allow* is offered by the runtime and
 * drawn by no surface"*): every surface draws it now, in the row, so the card, its plain-command
 * control, the no-`session` control and Home's rows offer it too. ⚑ R80's point that survives R95 —
 * **the CONVERSATION's grant is never *always*** — is still pinned element by element, and the
 * whole-card and whole-row *"no always"* are aimed at everything EXCEPT R95's own button (and, on the
 * card, the offer's persistence, which summarises it). The MCP card's read-back after *Allow once*
 * (`737` F-5, *Allowed once*) is pinned in `always-allow-on-every-surface.render.test.ts` §5.
 * ⚑ **And `739`'s review moved the PLAIN card's wholesale grant off *always*** (findings 6, 12, 30):
 * *Always allow create_issue this session* / *Always allowed this session* are now *Allow every
 * create_issue call for this conversation* / *Allowed every create_issue call for this conversation*
 * — so the controls that pinned the old words verbatim keep their point by the function both
 * surfaces read, and the new words are pinned in 🔴 subjects beside them.
 *
 * ⚑ **The premises are main's own host** (`a-press-that-stops-nothing-says-so.test.ts` §1 and §3,
 * `723`): the REAL `CodexRuntime` and `RuntimeHost` over a scripted app-server, so every card below
 * is the `RuntimeEventMessage` the window was SENT — through `toWireEvent`, which strips a field the
 * schema does not declare — folded by `acceptEvent` / `applyEvent`. ⛔ No card here holds a field
 * main could not have handed it. Where a control removes a field, it removes it from that captured
 * card and sends the result through the same wire and the same fold.
 *
 * ⚠️ **What is RED on `main` (`b9b1a4fc`) and why.** Main's host already sends both markers (`723`)
 * and no renderer file reads either: the MCP card is a plain command card — kind *command*,
 * *Approve*, *Always allow create_issue this session* under *Covers any create_issue command…*, and
 * no server, tool or parameter list; the R81 card says *Cancel turn* over *the whole turn is asked to
 * stop, and this request is refused*, on the card, on Home and on the person's queue.
 * ⚠️ **The new exports** (`ALLOW_ONCE`, `ALLOW_FOR_THIS_CONVERSATION`, `CANCEL_REQUEST`,
 * `MCP_TOOL_KIND`, `mcpToolAsker`, `mcpToolGrantCovers`, `CANCEL_STOPS_NOTHING`) are read through
 * the modules' namespaces and only inside subjects, so on `main` a subject fails on what `main`
 * draws and the controls still run.
 *
 * ⚠️ **SSR** ([[brobot2-ssr-tests-pass-vacuously]]) — each absence is asserted beside a reading the
 * same markup does hold, and markup is read with its comments stripped: the templates carry their
 * reasoning inline, and a comment is not a sentence a person reads. The engine's half — drawn,
 * legible, in order, at the transcript's width — is
 * `test/dom/when-codex-asks-to-run-an-mcp-tool.dom.test.ts`.
 */

beforeAll(captureTheCards)

// ─────────────────────────────────────────────────────────────────────────────────────────────
// §0 · the wire
// ─────────────────────────────────────────────────────────────────────────────────────────────

describe('§0 · what main’s host sends — the premise every section below stands on', () => {
  it('⚑ Codex’s approval reaches the window as a card that carries the call, and the DOM suite’s composers build that same card', () => {
    const { card: sent } = captured.asks
    expect(sent.mcpToolCall).toEqual({
      server: SERVER,
      tool: TOOL,
      parameters: [
        { name: 'repo', value: 'demo-org/notes-app' },
        { name: 'title', value: TITLE },
        { name: 'body', value: wordsForACard(BODY) },
      ],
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
      allow_all_for_session: [{ kind: 'tool', tool: TOOL, server: SERVER, listedAs }],
      allow_always: [{ kind: 'tool', tool: TOOL, server: SERVER, listedAs }],
      alwaysFile: join(captured.asks.home, 'brobot-kept-tool-approvals.json'),
    })
    expect(sent).toEqual(composedToolCard(codexAsks(), sent.id, captured.asks.home))
    // ⚑ The cards Codex offered no `session`, and one whose parameters could not all be listed.
    // ⚑ 736 · R95 — offered only `always`, the offer carries *Always allow* and no conversation grant.
    expect(captured.asksOnce.card.scope.availableDecisions).toEqual([
      'allow',
      'allow_always',
      'deny',
      'cancel',
    ])
    expect(captured.asksOnce.card).toEqual(
      composedToolCard(codexAsks(PARAMS, ['always']), 'number:60', captured.asksOnce.home),
    )
    expect(captured.asksTooMuch.card.mcpToolCall?.parametersOmitted).toBe(2)
    expect(captured.asksTooMuch.card.mcpToolCall?.parameters).toEqual([
      { name: 'repo', value: 'demo-org/notes-app' },
    ])
  })

  it('⚑ a multi-line value reaches the card as ONE line — the adapter’s `wordsForACard` folds it (so no card draws a newline in a value)', () => {
    const body = captured.asks.card.mcpToolCall?.parameters.find((one) => one.name === 'body')
    expect(BODY).toContain('\n')
    expect(body?.value).not.toContain('\n')
    expect(body?.value).toContain('Steps: 1. Start a Codex conversation')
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
  it('🔴 it says who asks, and names the server, the tool and every parameter — beside the disclosure, above it', async () => {
    const html = await card(cardItem(captured.asks), { provider: 'codex' })
    // ⛔ What `main` draws: no list at all.
    expect(at(html, 'permission-mcp-call'), 'no server, tool or parameter list').toBeGreaterThan(-1)
    // ⚑ Once verbatim — R80's heading, named from the provider (`providerName`, never typed).
    expect(textsOf(html, 'permission-mcp-asker')).toEqual(['Codex asks to run an MCP tool'])
    expect(textsOf(html, 'permission-mcp-asker')).toEqual([since730.mcpToolAsker('codex')])
    expect(textsOf(html, 'permission-mcp-server')).toEqual([SERVER])
    expect(textsOf(html, 'permission-mcp-tool')).toEqual([TOOL])
    expect(textsOf(html, 'permission-mcp-parameter-name')).toEqual(['repo', 'title', 'body'])
    expect(textsOf(html, 'permission-mcp-parameter-value')).toEqual([
      'demo-org/notes-app',
      TITLE,
      wordsForACard(BODY),
    ])
    expect(at(html, 'permission-mcp-parameters-omitted')).toBe(-1)
    // ⛔ **Beside the disclosure, never instead of it** (`071`): the block is still the whole call.
    expect(textsOf(html, 'permission-detail')).toEqual([
      `${TOOL} ${JSON.stringify(PARAMS)}`.replace(/\s+/g, ' '),
    ])
    expect(at(html, 'permission-mcp-call')).toBeGreaterThan(at(html, 'permission-action'))
    expect(at(html, 'permission-mcp-call')).toBeLessThan(at(html, 'permission-detail'))
  })

  it('🔴 736 · R97 — its answers are *Allow once*, *Always allow* (739), *Deny* and *Cancel request* in the row, *Allow for this conversation* apart under its own warning — and *always* is said only by R95’s own button and the offer’s persistence', async () => {
    // ⛔ On `main`: *Cancel turn* (R97 took the stop off its Cancel), and no word on it said *always*.
    // 🔴 739 · re-aimed — R95's *Always allow* was OFFERED (§0) and drawn by no surface (`736` F-1);
    // `739` draws it in the row, after the conversation's grant and before the refusals.
    const html = await card(cardItem(captured.asks), { provider: 'codex' })
    // ⛔ What `main` before `730` drew: *Approve*, and *Always allow create_issue this session*.
    expect(wordOn(html, 'allow')).not.toBe('Approve')
    expect(buttonsOf(html)).toEqual([
      'allow',
      'allow_always',
      'deny',
      'cancel',
      'allow_all_for_session',
    ])
    expect(captured.asks.card.scope.availableDecisions).toContain('allow_always')
    // ⚑ Once verbatim — R80's words.
    expect(wordOn(html, 'allow')).toBe('Allow once')
    expect(wordOn(html, 'allow_all_for_session')).toBe('Allow for this conversation')
    expect(wordOn(html, 'allow')).toBe(since730.ALLOW_ONCE)
    expect(wordOn(html, 'allow_all_for_session')).toBe(since730.ALLOW_FOR_THIS_CONVERSATION)
    // 🔴 739 · R95 — offered, and drawn: its word is R95's (`ALWAYS_ALLOW`).
    expect(wordOn(html, 'allow_always')).toBe('Always allow')
    expect(wordOn(html, 'allow_always')).toBe(since730.ALWAYS_ALLOW)
    expect(wordOn(html, 'deny')).toBe('Deny')
    // 🔴 736 · R97 — its Cancel stops nothing, and says so.
    expect(wordOn(html, 'cancel')).toBe('Cancel request')
    expect(wordOn(html, 'cancel')).toBe(since730.CANCEL_REQUEST)
    // ⚑ The wide grant is set apart: its warning comes after the row, and the button after that.
    expect(at(html, 'permission-wide-warning')).toBeGreaterThan(at(html, 'permission-cancel'))
    expect(at(html, 'permission-allow_all_for_session')).toBeGreaterThan(
      at(html, 'permission-wide-warning'),
    )
    // ⛔ **The conversation's grant is never *always*** — not its button, not its warning, not the
    // line under it.
    expect(wordOn(html, 'allow_all_for_session')).not.toMatch(/always/i)
    expect(textsOf(html, 'permission-wide-warning')[0]).not.toMatch(/always/i)
    expect(textsOf(html, 'permission-does-allow_all_for_session')[0]).not.toMatch(/always/i)
    expect(kindOf(html)).not.toMatch(/always/i)
    // 🔴 739 · re-aimed — the persistence drawn is still that of the buttons drawn, and since `739`
    // those are the offer's: `always`, beside the *Always allow* that makes it true. ⚑ R80's
    // *"never always"* still holds of everything else on the card — aimed there, not at nothing.
    expect(captured.asks.card.scope.persistence).toBe('always')
    expect(textsOf(html, 'permission-persistence')).toEqual(['always'])
    expect(words(withoutR95(html))).not.toMatch(/always/i)
    expect(words(html)).toMatch(/always/i)
    // ⚑ …on a card that does draw its words.
    expect(words(html)).toContain('Allow for this conversation')
  })

  it('🔴 the grant says what it covers — that tool on that server, whatever it is given, for this conversation — and never *command*', async () => {
    const html = await card(cardItem(captured.asks), { provider: 'codex' })
    const [warning] = textsOf(html, 'permission-wide-warning')
    expect(warning).toBeDefined()
    // ⛔ What `main` draws: *Covers any create_issue command for the rest of this session*.
    expect(warning).not.toContain('command')
    expect(warning).toBe(since730.mcpToolGrantCovers({ server: SERVER, tool: TOOL }, 'codex'))
    expect(warning).toContain(
      `every call to ${TOOL} on ${SERVER} for the rest of this conversation`,
    )
    expect(warning).toContain('whatever it is given')
    expect(warning).toContain(`${providerName('codex')} will not ask about ${TOOL} again`)
    // ⛔ **730 review — what the grant does NOT cover, never that the rest is asked about**: Codex
    // runs a tool its server marks read-only, or harmless and closed, with no ask (measured).
    expect(warning).toContain(`the grant does not cover ${SERVER}’s other tools`)
    expect(warning).not.toContain('still asked about')
  })

  it('🔴 730 review · the line under the conversation’s grant names the tool and the server — never *anything of this kind*', async () => {
    const html = await card(cardItem(captured.asks), { provider: 'codex' })
    const [line] = textsOf(html, 'permission-does-allow_all_for_session')
    // ⛔ What `main` (and the first cut of `730`) drew: `PERMISSION_EFFECTS`' generic sentence.
    expect(line).not.toContain('anything of this kind')
    expect(line).toBe(since730.mcpToolGrantDoes({ server: SERVER, tool: TOOL }))
    expect(line).toBe(
      `the agent may call ${TOOL} on ${SERVER}, whatever it is given, for this conversation`,
    )
    // ⚑ One field over: the plain command card keeps the generic sentence.
    const plainCard = await card(wiredItem(without(captured.asks.card, 'mcpToolCall')), {
      provider: 'codex',
    })
    expect(textsOf(plainCard, 'permission-does-allow_all_for_session')).toEqual([
      whatThisAnswerDoes(plain('allow_all_for_session')),
    ])
  })

  it('🔴 its kind is *MCP tool*, not *command*', async () => {
    const html = await card(cardItem(captured.asks), { provider: 'codex' })
    expect(kindOf(html)).toBe('MCP tool')
    expect(kindOf(html)).toBe(since730.MCP_TOOL_KIND)
  })

  // ⚑ **739 review (finding 20) · retitled** — it said *"drawn as `main` draws it"*, but this card
  // draws R95's *Always allow*, which `main` does not: its point is that the MARKER moves only the
  // words it gives (*Approve*, the kind, the wholesale grant's), never which buttons are drawn.
  it('⚑ THE CONTROL — the same card without `mcpToolCall` is a plain command card: the same buttons, and only the words the marker gives move', async () => {
    const plainCard = without(captured.asks.card, 'mcpToolCall')
    const html = await card(wiredItem(plainCard), { provider: 'codex' })
    expect(at(html, 'permission-mcp-call')).toBe(-1)
    expect(kindOf(html)).toBe('command')
    // 🔴 739 · re-aimed — the captured offer carries *Always allow*, drawn on every card since `739`
    // (§1 pins the MCP card's row exactly). ⚑ The marker moves the Allow's WORD, never which buttons
    // are drawn — so this control reads the MCP card's own row rather than a list, and holds as
    // written on both trees.
    const mcp = await card(cardItem(captured.asks), { provider: 'codex' })
    expect(buttonsOf(html)).toEqual(buttonsOf(mcp))
    expect(wordOn(html, 'allow_always')).toBe(wordOn(mcp, 'allow_always'))
    expect(wordOn(html, 'allow')).toBe('Approve')
    // ⚑ 736 · the Cancel's word is not this control's subject: R97 put R81's marker on the captured
    // card, so it moved on both cards alike — pinned, with its unmarked control, in §1's R97 test.
    // ⚑ By the function both surfaces read — and never the MCP card's words for its grant.
    // 🔴 739 review · re-aimed — this pinned *"Always allow create_issue this session"* verbatim; the
    // words moved off *always* (the next test pins them), so the control holds by the function.
    expect(wordOn(html, 'allow_all_for_session')).toBe(wideGrantLabel(TOOL))
    expect(wordOn(html, 'allow_all_for_session')).not.toBe(wordOn(mcp, 'allow_all_for_session'))
    expect(textsOf(html, 'permission-wide-warning')[0]).toContain('Covers')
    // 🔴 743 · re-aimed — `739` F-8: *for this conversation*, the words on its button.
    expect(words(html)).toContain(
      `Covers any ${TOOL} command for this conversation — not just this one.`,
    )
  })

  it('🔴 739 review · the plain card’s wholesale grant says what it does, for this conversation — *Allow every create_issue call for this conversation*, never *always*', async () => {
    const html = await card(wiredItem(without(captured.asks.card, 'mcpToolCall')), {
      provider: 'codex',
    })
    // ⛔ What `main` draws: *Always allow create_issue this session*, beside a card whose offer
    // carries R95's *Always allow* — the grant that is KEPT (findings 6, 12, 30).
    expect(wordOn(html, 'allow_all_for_session')).toBe(
      `Allow every ${TOOL} call for this conversation`,
    )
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
    ).toEqual(['Allow once', 'Always allow', 'Deny', 'Cancel request'])
  })

  it('⚑ THE CONTROL — a card Codex offered no `session` (only `always`) has no wide grant and no *Allow for this conversation*', async () => {
    const html = await card(cardItem(captured.asksOnce), { provider: 'codex' })
    // ⚑ 739 review · re-aimed, not filtered — this control's point is the WIDE grant; the row
    // itself is pinned whole by the subject above. Its ends are the same on both trees.
    expect(buttonsOf(html)).not.toContain('allow_all_for_session')
    expect(buttonsOf(html)[0]).toBe('allow')
    expect(buttonsOf(html).slice(-2)).toEqual(['deny', 'cancel'])
    expect(at(html, 'permission-wide-warning')).toBe(-1)
    expect(words(html)).not.toContain('Allow for this conversation')
    // ⚑ …on a card that draws its offer.
    expect(wordOn(html, 'deny')).toBe('Deny')
  })

  it('🔴 736 · R97 — the R80 card carries R81’s marker, so its Cancel says the request is cancelled and the turn is not asked to stop', async () => {
    // ⛔ On `main`: no marker — *Cancel turn* over the whole-turn line, and its Cancel also sent
    // `turn/interrupt` (R74; `723`’s `cancel` arm ended the turn `interrupted`).
    const html = await card(cardItem(captured.asks), { provider: 'codex' })
    expect(wordOn(html, 'cancel')).toBe('Cancel request')
    expect(textsOf(html, 'permission-does-cancel')).toEqual([R81_WORDS])
    expect(textsOf(html, 'permission-does-cancel')).toEqual([said730.CANCEL_STOPS_NOTHING])
    expect(words(html)).not.toContain('whole turn')
    // ⚑ THE CONTROL, one field over — the same card without the marker (a row written before `736`)
    // keeps the whole-turn line.
    const unmarked = await card(wiredItem(without(captured.asks.card, 'cancelStopsNothing')), {
      provider: 'codex',
    })
    expect(wordOn(unmarked, 'cancel')).toBe('Cancel turn')
    expect(textsOf(unmarked, 'permission-does-cancel')).toEqual([
      whatThisAnswerDoes(plain('cancel')),
    ])
    expect(textsOf(unmarked, 'permission-does-cancel')[0]).toContain(
      `the whole turn is ${ASKED_TO_STOP}`,
    )
  })

  it('🔴 parameters the adapter could not list are counted on the card', async () => {
    const html = await card(cardItem(captured.asksTooMuch), { provider: 'codex' })
    const omitted = textsOf(html, 'permission-mcp-parameters-omitted')
    expect(omitted, 'no omitted line').toHaveLength(1)
    expect(omitted[0]).toMatch(/^⚠️ 2 more parameters are part of this call/)
    // ⚑ …beside the one parameter that was listed.
    expect(textsOf(html, 'permission-mcp-parameter-name')).toEqual(['repo'])
  })

  it('🔴 730 review · the omitted line never calls a CUT block the whole call — and counts one in the singular', async () => {
    const tooMuch = captured.asksTooMuch.card
    // ⚑ The premise, off the host: the parameter too long to list made the block too long to hold.
    expect(tooMuch.detailOmitted, 'the host did not bound this call').toBeGreaterThan(0)
    const cut = textsOf(
      await card(cardItem(captured.asksTooMuch), { provider: 'codex' }),
      'permission-mcp-parameters-omitted',
    )
    expect(cut).toEqual([
      '⚠️ 2 more parameters are part of this call and not listed here — the block below holds the call, and says where it is cut.',
    ])
    // ⚑ One fact over, off main's own host: a call held WHOLE, with ONE parameter left out.
    const one = captured.asksOneUnlisted.card
    expect(one.detailOmitted, 'the host bounded this call').toBeUndefined()
    expect(one.mcpToolCall?.parametersOmitted).toBe(1)
    const html = await card(cardItem(captured.asksOneUnlisted), { provider: 'codex' })
    expect(textsOf(html, 'permission-mcp-parameters-omitted')).toEqual([
      '⚠️ 1 more parameter is part of this call and not listed here — the block below is the whole call.',
    ])
  })

  it("🔴 a tool name the adapter could not clean (`''`) draws no empty tool row — the server is still named", async () => {
    const call = captured.asks.card.mcpToolCall!
    const html = await card(
      wiredItem({ ...captured.asks.card, mcpToolCall: { ...call, tool: '' } }),
      {
        provider: 'codex',
      },
    )
    expect(textsOf(html, 'permission-mcp-server')).toEqual([SERVER])
    expect(at(html, 'permission-mcp-tool')).toBe(-1)
    expect(textsOf(html, 'permission-mcp-parameter-name')).toEqual(['repo', 'title', 'body'])
    // 🔴 **730 review — and every sentence that names the tool says *this tool*, never a gap**: the
    // grant is still offered on this card, and Home names it too.
    const [warning] = textsOf(html, 'permission-wide-warning')
    expect(warning).toContain(`every call to this tool on ${SERVER}`)
    expect(warning).toContain(`will not ask about this tool again`)
    expect(textsOf(html, 'permission-does-allow_all_for_session')).toEqual([
      `the agent may call this tool on ${SERVER}, whatever it is given, for this conversation`,
    ])
    // 🔴 743 · re-aimed — Home offers the grant under the card's own warning since `739` F-1 was
    // ruled (it drew a sentence saying where the grant was): read off Home's own row.
    const wide = homeRow(
      recordHolding(captured.asks.meta, {
        ...captured.asks.card,
        mcpToolCall: { ...call, tool: '' },
      }),
    ).decisions.at(-1)!
    const home = wide.kind === 'permission' ? (wide.warns ?? '') : ''
    expect(home).toContain(`every call to this tool on ${SERVER}`)
    expect(home).toContain('will not ask about this tool again')
    for (const said of [warning!, home]) expect(said).not.toMatch(/ {2}| on on /)
  })

  it('🔴 a card that does not know its conversation’s provider says *The provider asks*', async () => {
    for (const over of [{}, { provider: null }]) {
      const html = await card(cardItem(captured.asks), over)
      expect(textsOf(html, 'permission-mcp-asker'), JSON.stringify(over)).toEqual([
        'The provider asks to run an MCP tool',
      ])
      // ⚑ …and the grant's warning names no provider either.
      expect(textsOf(html, 'permission-wide-warning')[0], JSON.stringify(over)).toContain(
        `The provider will not ask about ${TOOL} again`,
      )
    }
    expect(since730.mcpToolAsker(null)).toBe('The provider asks to run an MCP tool')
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

  it('🔴 739 review · the plain card’s wholesale grant reads back *Allowed every create_issue call for this conversation* — never *Always allowed this session*', async () => {
    const html = await card(plainPressedWide(), { provider: 'codex' })
    // ⛔ What `main` draws: *Always allowed this session*.
    expect(textsOf(html, 'permission-verdict')).toEqual([
      `Allowed every ${TOOL} call for this conversation`,
    ])
    expect(textsOf(html, 'permission-verdict')[0]).not.toMatch(/always/i)
  })
})

// ─────────────────────────────────────────────────────────────────────────────────────────────
// §2 · R80 — Home
// ─────────────────────────────────────────────────────────────────────────────────────────────

describe('§2 · R80 — Home’s row for the same request', () => {
  // 🔴 743 · re-aimed — `739` F-1, ruled by the PM: *"Where Always allow is a one-click answer
  // (Home, the person's queue), Allow for this conversation is too."* It pinned the sentence saying
  // the grant was not offered here.
  it('🔴 offers *Allow once*, and the conversation’s grant — the tool, the server — in R80’s words, under the card’s warning', async () => {
    const row = homeRow(recordOf(captured.asks))
    // ⛔ What `main` draws: *Allow once* · *Always allow* · *Deny* · *Cancel*, and a sentence saying
    // *Allow for this conversation is not offered here*.
    expect(row.decisions.map((one) => one.label)).not.toContain('Allow')
    expect(row.decisions.map((one) => one.label)).toEqual([
      'Allow once',
      'Always allow',
      'Deny',
      'Cancel',
      'Allow for this conversation',
    ])
    expect(row.decisions[0]?.label).toBe(since730.ALLOW_ONCE)
    const wide = row.decisions.at(-1)!
    expect(wide.label).toBe(since730.ALLOW_FOR_THIS_CONVERSATION)
    expect(answerFor(wide)).toEqual({ permission: { outcome: 'allow_all_for_session' } })
    // ⚑ The card's own warning and the card's own line under the button, word for word.
    expect(wide.kind === 'permission' ? wide.warns : null).toBe(
      since730.mcpToolGrantCovers({ server: SERVER, tool: TOOL }, 'codex'),
    )
    expect(said730.whatThisAnswerDoes(wide)).toBe(
      `the agent may call ${TOOL} on ${SERVER}, whatever it is given, for this conversation`,
    )
    const html = await renderHome(row)
    expect(permissionAnswers(html).map((one) => one.word)).toEqual([
      'Allow once',
      'Always allow',
      'Deny',
      'Cancel request',
      'Allow for this conversation',
    ])
    expect(
      permissionAnswers(html).flatMap((one) => (one.warns === null ? [] : [one.warns])),
    ).toEqual([since730.mcpToolGrantCovers({ server: SERVER, tool: TOOL }, 'codex')])
    expect(
      permissionAnswers(html).flatMap((one) => (one.warns === null ? [] : [one.warns]))[0],
    ).toContain(`every call to ${TOOL} on ${SERVER} for the rest of this conversation`)
    // 🔴 739 · re-aimed — R95's own button says *always*; nothing else on the row does (R80).
    expect(words(withoutR95(html))).not.toMatch(/always/i)
    expect(words(html)).toMatch(/always/i)
  })

  it('⚑ THE CONTROL — a plain command row, one field over, keeps *Allow* and the plain sentence', async () => {
    const row = homeRow(
      recordHolding(captured.asks.meta, without(captured.asks.card, 'mcpToolCall')),
    )
    // 🔴 739 · re-aimed — the captured offer's *Always allow* is on this row as on the MCP row (§2's
    // subject pins that row exactly); ⚑ one field over, only the Allow's word moves.
    const mcpWords = homeRow(recordOf(captured.asks)).decisions.map((one) => one.label)
    // 🔴 743 · re-aimed — and the conversation's grant, after the row since `739` F-1 was ruled,
    // in the plain card's words (R80's are the MCP card's alone).
    const asPlain = mcpWords.map((word) =>
      word === 'Allow once'
        ? 'Allow'
        : word === 'Allow for this conversation'
          ? wideGrantLabel(TOOL)
          : word,
    )
    expect(row.decisions.map((one) => one.label)).toEqual(asPlain)
    expect(row.decisions[0]?.label).toBe('Allow')
    // ⚑ By the function every surface reads — and not the MCP row's warning. 🔴 743 · re-aimed —
    // it pinned the sentence saying where the grant was; since `739` F-1 was ruled the grant is here.
    const wide = row.decisions.at(-1)!
    expect(wide.label).toBe(wideGrantLabel(TOOL))
    const warns = wide.kind === 'permission' ? wide.warns : undefined
    expect(warns).toContain(`Covers any ${TOOL} command for this conversation`)
    expect(warns).not.toBe(since730.mcpToolGrantCovers({ server: SERVER, tool: TOOL }, 'codex'))
    expect(said730.whatThisAnswerDoes(wide)).toBe(
      'the agent may do anything of this kind for this conversation',
    )
    const html = await renderHome(row)
    expect(permissionAnswers(html).map((one) => one.word)).toEqual(
      asPlain.map((word) =>
        word === 'Allow' ? 'Approve' : word === 'Cancel' ? 'Cancel request' : word,
      ),
    )
  })

  it('🔴 739 review · the plain row names the wholesale grant in the card’s words — *Allow every create_issue call for this conversation*, never *always*', () => {
    const row = homeRow(
      recordHolding(captured.asks.meta, without(captured.asks.card, 'mcpToolCall')),
    )
    // 🔴 743 · re-aimed — the button and its warning, on the row (`739` F-1 and F-8).
    const wide = row.decisions.at(-1)!
    expect(wide.label).toBe(`Allow every ${TOOL} call for this conversation`)
    expect(wide.kind === 'permission' ? wide.warns : null).toBe(
      `⚠ Covers any ${TOOL} command for this conversation — not just this one. ` +
        `Nothing will ask again, whatever it runs.`,
    )
  })

  it('🔴 736 · R97 — the words are Home’s own outside the one it was given — its Deny and its Cancel are unchanged on the MCP row, and only its Cancel carries R81’s marker', () => {
    const row = homeRow(recordOf(captured.asks))
    const byOutcome = new Map(
      row.decisions.map((one) => [
        one.kind === 'permission' ? one.decision.outcome : one.kind,
        one,
      ]),
    )
    expect(byOutcome.get('deny')?.label).toBe('Deny')
    expect(byOutcome.get('cancel')?.label).toBe('Cancel')
    // 🔴 739 · re-aimed — offered, and on the row since `739` under R95's word, carrying no marker.
    expect(byOutcome.get('allow_always')?.label).toBe('Always allow')
    // 🔴 736 · R97 — the R80 card carries R81's marker now, and only its Cancel is handed it.
    // ⛔ On `main`: no decision on it carried the marker (the R80 card never did).
    expect(
      row.decisions
        .filter((one) => 'stopsNothing' in one)
        .map((one) => (one.kind === 'permission' ? one.decision.outcome : one.kind)),
    ).toEqual(['cancel'])
  })
})
