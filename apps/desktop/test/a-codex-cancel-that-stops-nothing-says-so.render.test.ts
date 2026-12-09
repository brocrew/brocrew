import { supplyPermissionQueue } from './helpers/queue-fixtures'
import { permissionAnswers } from './helpers/rendered-markup.render.fixture'
import { beforeAll, afterEach, describe, expect, it } from 'vitest'
import PersonsQueue from '../src/renderer/src/components/PersonsQueue.vue'
import TranscriptView from '../src/renderer/src/components/TranscriptView.vue'
import { answerFor, type AttentionRequest } from '../src/renderer/src/lib/attention'
import * as since730 from '../src/renderer/src/lib/permission-offer'
import { usePersonsQueue } from '../src/renderer/src/lib/persons-queue'
import { type TranscriptItem } from '../src/renderer/src/lib/transcript'
import {
  whatThisAnswerDoes,
  type AttentionDecision,
} from '../src/renderer/src/lib/user-input-offer'
import * as said730 from '../src/renderer/src/lib/user-input-offer'
import { ASKED_TO_STOP } from '../src/shared/how-work-stopped'
import { providerName } from '../src/shared/runtime-ipc'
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
  plain,
  R81_WORDS,
  homeRow,
  recordHolding,
  renderHome,
} from './when-codex-asks-to-run-an-mcp-tool.render.fixture'
import { answerTheCatalogue } from './dom/answered-catalogue'

/**
 * R81: a card whose Cancel cannot stop the turn does not say it will, on the card, on Home’s row and
 * in the person’s queue, and the transcript hands the R80 card the provider it names. The shared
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
    expect(wordOn(html, 'cancel')).toBe(since730.CANCEL_REQUEST)
    // ⚑ Once verbatim — R81's words — and composed from the one ask the app names.
    expect(textsOf(html, 'permission-does-cancel')).toEqual([R81_WORDS])
    expect(textsOf(html, 'permission-does-cancel')).toEqual([said730.CANCEL_STOPS_NOTHING])
    expect(said730.CANCEL_STOPS_NOTHING).toBe(
      `cancels the request; the turn is not ${ASKED_TO_STOP}`,
    )
    // ⚑ Its Deny is untouched by R81 — the marker is about the Cancel. ⚑ 728 · R93: and it names the
    // SERVER, which a Deny on a server's card tells no — the agent is refused nothing.
    expect(wordOn(html, 'deny')).toBe('Deny')
    expect(textsOf(html, 'permission-does-deny')).toEqual([
      `${A_SERVER_ASKS.serverName} is told no`,
    ])
  })

  it('⚑ THE CONTROL — a double that lags the wire (the turnless card WITHOUT its marker) draws the old words', async () => {
    const html = await card(wiredItem(without(captured.serverNoTurn.card, 'cancelStopsNothing')))
    expect(wordOn(html, 'cancel')).toBe('Cancel turn')
    expect(textsOf(html, 'permission-does-cancel')).toEqual([whatThisAnswerDoes(plain('cancel'))])
  })

  it('⚑ 728 · a turnless card stored BEFORE 728 (R81’s marker, no `mcpServerAsks`) keeps R81’s Cancel and a Deny’s own line', async () => {
    // ⚑ Rows written before `728` carry no server marker, so they take the card's non-server arm —
    // and there R81's Cancel line must stay beside the Cancel alone (`730 M18`).
    const html = await card(wiredItem(without(captured.serverNoTurn.card, 'mcpServerAsks')))
    expect(textsOf(html, 'permission-does-cancel')).toEqual([R81_WORDS])
    expect(textsOf(html, 'permission-does-deny')).toEqual([whatThisAnswerDoes(plain('deny'))])
  })

  it('⚑ the marker is read beside a Cancel only — a Deny handed it still says what a Deny does', () => {
    expect(whatThisAnswerDoes({ ...plain('deny'), stopsNothing: true })).toBe(
      whatThisAnswerDoes(plain('deny')),
    )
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
    expect(whatThisAnswerDoes(cancel)).not.toBe(whatThisAnswerDoes(plain('cancel')))
    expect(whatThisAnswerDoes(cancel)).toBe(said730.CANCEL_STOPS_NOTHING)
    // ⚑ Home keeps its own word for the press.
    expect(cancel.label).toBe('Cancel')
    const html = await renderHome(row)
    // ⚑ 728 · R93 — Home's Deny names the server too, from the same function.
    // ⚑ W4.28 — and *I opened it* first, said as what the server is told.
    expect(permissionAnswers(html).map((one) => one.says)).toEqual([
      `${A_SERVER_ASKS.serverName} is told you opened its link`,
      `${A_SERVER_ASKS.serverName} is told no`,
      R81_WORDS,
    ])
    expect(words(html)).not.toContain('whole turn')
    // ⛔ **Renderer-only**: the payload is built from the outcome alone.
    expect(answerFor(cancel)).toEqual({ permission: { outcome: 'cancel' } })
    // ⚑ …and only the Cancel carries it.
    const deny = row.decisions.find(
      (one) => one.kind === 'permission' && one.decision.outcome === 'deny',
    )
    expect(deny === undefined ? undefined : 'stopsNothing' in deny).toBe(false)
  })

  it('🔴 736 · R97 — the card that named its turn says R81’s line on Home too, and sends the plain outcome', async () => {
    // ⛔ On `main`: this card carried no marker, and Home's Cancel said the whole-turn line.
    const row = homeRow(recordOf(captured.serverItsTurn))
    const cancel = cancelOf(row)
    expect('stopsNothing' in cancel).toBe(true)
    expect(whatThisAnswerDoes(cancel)).toBe(said730.CANCEL_STOPS_NOTHING)
    const html = await renderHome(row)
    expect(permissionAnswers(html).map((one) => one.says)[2]).toBe(R81_WORDS)
    expect(words(html)).not.toContain('whole turn')
    expect(answerFor(cancel)).toEqual({ permission: { outcome: 'cancel' } })
    // ⚑ THE CONTROL, one field over — the same card without the marker (a row written before `736`)
    // keeps the whole-turn line on Home, and carries none.
    const unmarked = homeRow(
      recordHolding(
        captured.serverItsTurn.meta,
        without(captured.serverItsTurn.card, 'cancelStopsNothing'),
      ),
    )
    expect('stopsNothing' in cancelOf(unmarked)).toBe(false)
    expect(whatThisAnswerDoes(cancelOf(unmarked))).toBe(
      `the whole turn is ${ASKED_TO_STOP}, and this request is refused`,
    )
    expect(
      permissionAnswers(await renderHome(unmarked)).find((answer) => answer.outcome === 'cancel')
        ?.says,
    ).toBe(whatThisAnswerDoes(plain('cancel')))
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
    // ⚑ W4.28 review — no *I opened it* on the queue: its row does not show the link.
    expect(answers.map((one) => one.word)).toEqual(['Deny', 'Cancel request'])
    // ⛔ What `main` draws: the whole-turn line.
    expect(answers[1]?.says).not.toContain('whole turn')
    expect(answers[1]?.says).toBe(R81_WORDS)
    expect(answers[1]?.says).toBe(said730.CANCEL_STOPS_NOTHING)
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
    // ⚑ W4.28 review — no *I opened it* on the queue: its row does not show the link.
    expect(answers.map((one) => one.word)).toEqual(['Deny', 'Cancel turn'])
    expect(answers[1]?.says).toBe(whatThisAnswerDoes(plain('cancel')))
  })
})

// ─────────────────────────────────────────────────────────────────────────────────────────────
// §5 · the hop — the transcript hands the card its provider
// ─────────────────────────────────────────────────────────────────────────────────────────────

describe('§5 · the transcript hands the R80 card the provider it names', () => {
  const view = (items: TranscriptItem[], over: Record<string, unknown> = {}): Promise<string> =>
    render(TranscriptView, { items, ...over })

  it('🔴 in a Codex conversation’s transcript the card says *Codex asks to run an MCP tool*', async () => {
    const html = await view(recordOf(captured.asks).transcript.items, { provider: 'codex' })
    expect(textsOf(html, 'permission-mcp-asker')).toEqual([
      `${providerName('codex')} asks to run an MCP tool`,
    ])
  })

  it('🔴 a view that does not know its provider hands the card none — it says *The provider asks*', async () => {
    const html = await view(recordOf(captured.asks).transcript.items)
    expect(textsOf(html, 'permission-mcp-asker')).toEqual(['The provider asks to run an MCP tool'])
  })
})
