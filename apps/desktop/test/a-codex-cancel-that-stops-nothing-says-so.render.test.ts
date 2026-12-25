import { supplyPermissionQueue } from './helpers/queue-fixtures'
import { permissionAnswers } from './helpers/rendered-markup.render.fixture'
import { beforeAll, afterEach, describe, expect, it } from 'vitest'
import PersonsQueue from '../src/renderer/src/components/PersonsQueue.vue'
import { answerFor, type AttentionRequest } from '../src/renderer/src/lib/attention'
import { usePersonsQueue } from '../src/renderer/src/lib/persons-queue'
import {
  whatThisAnswerDoes,
  type AttentionDecision,
} from '../src/renderer/src/lib/user-input-offer'
import {
  captureTheCards,
  AT,
  A_SERVER_ASKS,
  captured,
  recordOf,
  wiredItem,
  cardItem,
  without,
  render,
  card,
  words,
  textsOf,
  wordOn,
  R81_WORDS,
  homeRow,
  recordHolding,
  renderHome,
} from './when-codex-asks-to-run-an-mcp-tool.render.fixture'
import { answerTheCatalogue } from './dom/answered-catalogue'

/**
 * R81: a card whose Cancel cannot stop the turn does not say it will, on the card, on Home’s row and
 * in the person’s queue. The shared
 * fixture is `when-codex-asks-to-run-an-mcp-tool.render.fixture.ts`.
 */

beforeAll(answerTheCatalogue)
beforeAll(captureTheCards)

// ─────────────────────────────────────────────────────────────────────────────────────────────
// §3 · R81 — the card
// ─────────────────────────────────────────────────────────────────────────────────────────────

describe('§3 · R81 — a card whose Cancel cannot stop the turn does not say it will', () => {
  it('🔴 the server’s card from a turnless frame labels its Cancel *Cancel request* and says only what the press does', async () => {
    const html = await card(cardItem(captured.serverNoTurn), { provider: 'codex' })
    // ⛔ What `main` draws: *Cancel turn* over *the whole turn is asked to stop, and this request is refused*.
    expect(words(html)).not.toContain('whole turn')
    expect(wordOn(html, 'cancel')).toBe('Cancel request')
    // ⚑ Once verbatim — R81's words — and composed from the one ask the app names.
    expect(textsOf(html, 'permission-does-cancel')).toEqual([R81_WORDS])
    // ⚑ Its Deny is untouched by R81 — the marker is about the Cancel. ⚑ 728 · R93: and it names the
    // SERVER, which a Deny on a server's card tells no — the agent is refused nothing.
    expect(wordOn(html, 'deny')).toBe('Deny')
    expect(textsOf(html, 'permission-does-deny')).toEqual([
      `${A_SERVER_ASKS.serverName} is told no.`,
    ])
  })

  it('⚑ THE CONTROL — a double that lags the wire (the turnless card WITHOUT its marker) draws the old words', async () => {
    const html = await card(wiredItem(without(captured.serverNoTurn.card, 'cancelStopsNothing')))
    expect(wordOn(html, 'cancel')).toBe('Stop the agent')
    expect(textsOf(html, 'permission-does-cancel')).toEqual([])
  })

  it('⚑ 728 · a turnless card stored BEFORE 728 (R81’s marker, no `mcpServerAsks`) keeps R81’s Cancel and a Deny’s own line', async () => {
    // ⚑ Rows written before `728` carry no server marker, so they take the card's non-server arm —
    // and there R81's Cancel line must stay beside the Cancel alone (`730 M18`).
    const html = await card(wiredItem(without(captured.serverNoTurn.card, 'mcpServerAsks')))
    expect(textsOf(html, 'permission-does-cancel')).toEqual([R81_WORDS])
    expect(textsOf(html, 'permission-does-deny')).toEqual(['Not this time.'])
  })
})

// ─────────────────────────────────────────────────────────────────────────────────────────────
// §4 · R81 — Home and the person's queue
// ─────────────────────────────────────────────────────────────────────────────────────────────

describe('§4 · R81 — Home’s row says the same line under its Cancel, and never sends the marker', () => {
  const cancelOf = (row: AttentionRequest): AttentionDecision => {
    const cancel = row.decisions.find(
      (one) => one.kind === 'permission' && one.decision.outcome === 'cancel',
    )
    if (cancel === undefined) throw new Error('the row offers no Cancel')
    return cancel
  }

  it('🔴 the Cancel on Home says R81’s line, the row reads no *whole turn*, and what it sends is the plain outcome', async () => {
    const row = homeRow(recordOf(captured.serverNoTurn))
    const cancel = cancelOf(row)
    // ⛔ What `main` draws: the whole-turn line.
    expect(whatThisAnswerDoes(cancel)).toBe(R81_WORDS)
    expect(cancel.label).toBe('Cancel request')
    const html = await renderHome(row)
    // ⚑ 728 · R93 — Home's Deny names the server too, from the same function.
    // ⚑ and *I opened it* first, said as what the server is told.
    expect(permissionAnswers(html).map((one) => one.says)).toEqual([
      `${A_SERVER_ASKS.serverName} is told you opened its link.`,
      `${A_SERVER_ASKS.serverName} is told no.`,
      R81_WORDS,
    ])
    expect(words(html)).not.toContain('whole turn')
    // ⛔ **Renderer-only**: the payload is built from the outcome alone.
    expect(answerFor(cancel)).toEqual({ permission: { outcome: 'cancel' } })
  })

  it('🔴 736 · R97 — the card that named its turn says R81’s line on Home too, and sends the plain outcome', async () => {
    // ⛔ On `main`: this card carried no marker, and Home's Cancel said the whole-turn line.
    const row = homeRow(recordOf(captured.serverItsTurn))
    const cancel = cancelOf(row)
    expect(whatThisAnswerDoes(cancel)).toBe(R81_WORDS)
    const html = await renderHome(row)
    expect(permissionAnswers(html).map((one) => one.says)[2]).toBe(R81_WORDS)
    expect(words(html)).not.toContain('whole turn')
    expect(answerFor(cancel)).toEqual({ permission: { outcome: 'cancel' } })
    // One field over: the same card without the marker stops the agent, and says so.
    const unmarked = homeRow(
      recordHolding(
        captured.serverItsTurn.meta,
        without(captured.serverItsTurn.card, 'cancelStopsNothing'),
      ),
    )
    expect(cancelOf(unmarked).label).toBe('Stop the agent')
  })
})

describe('§4b · R81 — the person’s queue copies the live row’s line', () => {
  afterEach(() => {
    usePersonsQueue().forget()
  })

  it('🔴 the person’s queue draws R81’s line under the Cancel of a card that cannot stop the turn', async () => {
    const live = homeRow(recordOf(captured.serverNoTurn))
    const row = supplyPermissionQueue([live], AT).find((one) => one.key === live.key)
    if (row === undefined) throw new Error('the person’s queue drew no row')
    const html = await render(PersonsQueue, {})
    const answers = permissionAnswers(html)
    // ⚑ No *I opened it* on the queue: its row does not show the link.
    expect(answers.map((one) => one.word)).toEqual(['Deny', 'Cancel request'])
    // ⛔ What `main` draws: the whole-turn line.
    expect(answers[1]?.says).not.toContain('whole turn')
    expect(answers[1]?.says).toBe(R81_WORDS)
  })

  it('⚑ THE CONTROL — the same card without the marker (a row written before `736`) keeps the whole-turn line on the queue', async () => {
    const live = homeRow(
      recordHolding(
        captured.serverItsTurn.meta,
        without(captured.serverItsTurn.card, 'cancelStopsNothing'),
      ),
    )
    supplyPermissionQueue([live], AT)
    const html = await render(PersonsQueue, {})
    const answers = permissionAnswers(html)
    // ⚑ No *I opened it* on the queue: its row does not show the link.
    expect(answers.map((one) => one.word)).toEqual(['Deny', 'Stop the agent'])
  })
})
