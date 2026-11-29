import { supplyPermissionQueue } from './helpers/queue-fixtures'
import { permissionAnswers } from './helpers/rendered-markup'
import type { TranscriptEvent } from '../src/shared/conversation-events'
import { join } from 'node:path'
import { beforeAll, afterEach, describe, expect, it } from 'vitest'
import { ref } from 'vue'
import type { PermissionOutcome } from '@brobot2/runtime'
import { toWireEvent } from '../src/main/runtime/event-wire'
import PersonsQueue from '../src/renderer/src/components/PersonsQueue.vue'
import { answerFor } from '../src/renderer/src/lib/attention'
import { type KeptGrant } from '../src/renderer/src/lib/permission-offer'
import * as since739 from '../src/renderer/src/lib/permission-offer'
import { usePersonsQueue } from '../src/renderer/src/lib/persons-queue'
import { acceptEvent, createSessionRecord } from '../src/renderer/src/lib/session-record'
import { CANCEL_STOPS_NOTHING, whatThisAnswerDoes } from '../src/renderer/src/lib/user-input-offer'
import { asTheWireWouldCarry } from './lib/the-wire'
import {
  captureTheCards,
  AT,
  SERVER,
  TOOL,
  PREFIX,
  captured,
  keptFileOf,
  RM_GRANTS,
  RM_OFFER,
  FILE_740,
  MAKE_BUILD_SAID,
  MAKE_BUILD_GRANTS,
  MAKE_BUILD_OFFER,
  claudeCard,
  recordOf,
  cardItem,
  wiredItem,
  withNoToolName,
  homeRow,
  render,
  card,
  renderHome,
  words,
  textsOf,
  count,
  wordOn,
  buttonsOf,
  classesOf,
  plain,
  decisionFor,
  THE_KEPT_LINE,
  keptLine,
  mcpLine,
  mcpKept,
  RM_ALSO,
  RM_ELSEWHERE_GRANTS,
  NOT_KEPT_740,
  keptLineBy,
} from './always-allow.render.fixture'

/**
 * Always allow across the card, Home, the person's queue, failed keeps and settled read-back.
 * Codex cards come through the scripted host; Claude cards through toWireEvent. Both use
 * acceptEvent. SSR assertions pair each absence with a positive control; browser presses are
 * covered by test/dom/always-allow-on-every-surface.dom.test.ts.
 */

beforeAll(captureTheCards)

describe('§0 · what main’s host sends — the premise every section below stands on', () => {
  it('⚑ Codex’s MCP card offers *Always allow* with the rule it keeps and the file it is kept in', () => {
    const { card: sent, home } = captured.asks
    expect(sent.scope.availableDecisions).toEqual([
      'allow',
      'allow_all_for_session',
      'allow_always',
      'deny',
      'cancel',
    ])
    expect(sent.scope.persistence).toBe('always')
    const listedAs = `mcp__${SERVER}__${TOOL}`
    expect(sent.scope.grants?.allow_always).toEqual([
      { kind: 'tool', tool: TOOL, server: SERVER, listedAs },
    ])
    expect(sent.scope.grants?.alwaysFile).toBe(join(home, 'brobot-kept-tool-approvals.json'))
    // ⚑ One fact over: Codex offered no `always`, and the card carries neither the answer nor its rule.
    const none = captured.asksNoAlways.card
    expect(none.scope.availableDecisions).toEqual([
      'allow',
      'allow_all_for_session',
      'deny',
      'cancel',
    ])
    expect(none.scope.grants?.allow_always).toBeUndefined()
    expect(none.scope.grants?.alwaysFile).toBeUndefined()
  })

  it('⚑ a Codex command whose ONLY accept is its prefix rule is offered *Always allow*, *Deny* and *Cancel* — the rule and `rules/default.rules` named', () => {
    const { card: sent, home } = captured.alwaysOnly
    expect(sent.scope.availableDecisions).toEqual(['allow_always', 'deny', 'cancel'])
    expect(sent.scope.noPositiveBecause).toBeUndefined()
    expect(sent.scope.grants).toEqual({
      allow_always: [{ kind: 'command-prefix', prefix: PREFIX }],
      alwaysFile: join(home, 'rules', 'default.rules'),
    })
    expect(sent.scope.amendments).toEqual([{ kind: 'exec', detail: PREFIX.join(' ') }])
    // ⚑ One fact over: no amendment offered — a plain accept, and no grant to keep.
    expect(captured.noAmendment.card.scope.availableDecisions).toEqual(['allow', 'deny', 'cancel'])
    expect(captured.noAmendment.card.scope.grants).toBeUndefined()
    expect(captured.noAmendment.card.scope.amendments).toEqual(sent.scope.amendments)
  })

  it('⚑ `739` round 2 — a Codex command offered a plain accept AND its prefix rule: *Approve* · *Always allow* · *Deny* · *Cancel*, the same rule and file — and *Approve* pressed is taken and recorded', () => {
    const { card: sent, home } = captured.acceptOrKeep
    expect(sent.scope.availableDecisions).toEqual(['allow', 'allow_always', 'deny', 'cancel'])
    expect(sent.scope.grants).toEqual({
      allow_always: [{ kind: 'command-prefix', prefix: PREFIX }],
      alwaysFile: join(home, 'rules', 'default.rules'),
    })
    expect(sent.scope.amendments).toEqual([{ kind: 'exec', detail: PREFIX.join(' ') }])
    const approved = captured.acceptOrKeepApproved
    expect(approved.ack).toEqual({ outcome: 'taken' })
    expect(
      approved.messages
        .map((message) => message.event)
        .filter((event) => event.type === 'user_decision')
        .map((event) => (event as { outcome: string }).outcome),
    ).toEqual(['allow'])
  })

  it('⚑ `736` F-6 — a keep that fails is refused, the request still waiting, and no decision is recorded', () => {
    const { ack, messages } = captured.keepRefused
    expect(ack?.outcome).toBe('refused')
    expect(ack?.outcome === 'refused' ? ack.stillOpen : null).toBe(true)
    expect(ack?.outcome === 'refused' ? ack.reason.length : 0).toBeGreaterThan(0)
    // ⚑ `740` (on `main` since 5f406f2f) — the host says a failed keep as one, in its own words.
    expect(ack?.outcome === 'refused' ? ack.reason : null).toBe(NOT_KEPT_740)
    expect(messages.some((message) => message.event.type === 'user_decision')).toBe(false)
    // ⚑ One fact over: *Allow once* on the same card is taken and recorded.
    expect(captured.pressedOnce.ack).toEqual({ outcome: 'taken' })
    expect(
      captured.pressedOnce.messages.filter((message) => message.event.type === 'user_decision'),
    ).toHaveLength(1)
  })
})

// ─────────────────────────────────────────────────────────────────────────────────────────────
// §1 · the card
// ─────────────────────────────────────────────────────────────────────────────────────────────

describe('§1 · the card draws *Always allow*, and says what it keeps and where', () => {
  it('🔴 Codex’s MCP card: *Always allow* in the row, its line naming the rule AND the file verbatim, and the `kept grant` row', async () => {
    const one = captured.asks
    const html = await card(cardItem(one))
    const file = keptFileOf(one)
    // ⛔ What `main` draws: *Allow once* · *Deny* · *Cancel request*, and no *Always allow*.
    expect(buttonsOf(html)).toEqual([
      'allow',
      'allow_always',
      'deny',
      'cancel',
      'allow_all_for_session',
    ])
    // ⚑ Once verbatim — R95's word — and by the constant every surface says.
    expect(wordOn(html, 'allow_always')).toBe('Always allow')
    expect(wordOn(html, 'allow_always')).toBe(since739.ALWAYS_ALLOW)
    // ⚑ The line under it: the rule and the file, as the wire names them.
    const [line] = textsOf(html, 'permission-does-allow_always')
    expect(line).toBe(mcpLine(file))
    expect(line).toContain(file)
    expect(line).toBe(keptLineBy(since739.keptGrantOf(one.card.scope)!))
    // ⚑ …and the disclosure row, from the function Home reads too.
    expect(textsOf(html, 'permission-always-keeps')).toEqual([mcpKept(file)])
    expect(textsOf(html, 'permission-always-keeps')).toEqual([
      since739.keptGrantSaid(since739.keptGrantOf(one.card.scope)),
    ])
    // ⚑ The offer's own persistence: every button it summarises is drawn now.
    expect(textsOf(html, 'permission-persistence')).toEqual(['always'])
    // ⚑ …on a card that still says its other words.
    expect(wordOn(html, 'allow')).toBe('Allow once')
  })

  it('⚑ THE CONTROL — the card Codex offered no `always`: no *Always allow*, no `kept grant` row, and its other lines as they were', async () => {
    const html = await card(cardItem(captured.asksNoAlways))
    expect(buttonsOf(html)).toEqual(['allow', 'deny', 'cancel', 'allow_all_for_session'])
    expect(wordOn(html, 'allow_always')).toBeUndefined()
    expect(count(html, 'permission-always-keeps')).toBe(0)
    expect(words(html)).not.toContain('beyond this conversation')
    // ⚑ The lines it does draw, each the one every surface says.
    expect(textsOf(html, 'permission-does-allow')).toEqual([whatThisAnswerDoes(plain('allow'))])
    expect(textsOf(html, 'permission-does-allow')).toEqual(['the agent may do this once'])
    expect(textsOf(html, 'permission-does-deny')).toEqual([whatThisAnswerDoes(plain('deny'))])
    expect(textsOf(html, 'permission-does-cancel')).toEqual([CANCEL_STOPS_NOTHING])
    expect(textsOf(html, 'permission-persistence')).toEqual(['session'])
  })

  it('🔴 the (composed) Claude `rm` card’s line adds what its press also covers for this conversation — the edits, and never its own folder, which adds nothing', async () => {
    const html = await card(
      wiredItem('claude', claudeCard('rm -f zz736.txt', RM_OFFER, RM_GRANTS)),
      { provider: 'claude' },
    )
    // ⛔ What `main` draws: no *Always allow*, no line.
    expect(wordOn(html, 'allow_always')).toBe('Always allow')
    const [line] = textsOf(html, 'permission-does-allow_always')
    expect(line).toBe(
      `${keptLine('Bash(rm -f zz736.txt)', '/tmp/x/home/settings.json')}; for this conversation it also covers: ${RM_ALSO}`,
    )
    expect(line).toBe(
      keptLineBy(
        since739.keptGrantOf({ availableDecisions: RM_OFFER, grants: RM_GRANTS, cwd: '/tmp/x' })!,
      ),
    )
    expect(textsOf(html, 'permission-always-keeps')).toEqual([
      `beyond this conversation, its grant keeps: Bash(rm -f zz736.txt) — in /tmp/x/home/settings.json; for this conversation it also covers: ${RM_ALSO}`,
    ])
    // ⛔ Round 2 (#17) — never *"the same request is still asked"* beside the rule that covers it,
    // under *Always allow* or in its row (each read beside the positive above, the whole line).
    for (const said of [line!, ...textsOf(html, 'permission-always-keeps')]) {
      expect(said).not.toContain('the same request is still asked')
      expect(said).not.toContain('working in /tmp/x')
    }
    // ⚑ In the row after the conversation's grant and before the refusals — the terminal's order.
    expect(buttonsOf(html)).toEqual([
      'allow',
      'allow_for_session',
      'allow_always',
      'deny',
      'cancel',
      'allow_all_for_session',
    ])
  })

  it('🔴 …one fact over, a folder that is NOT the conversation’s own IS said as what the press also covers', async () => {
    const html = await card(
      wiredItem('claude', claudeCard('rm -f zz736.txt', RM_OFFER, RM_ELSEWHERE_GRANTS)),
      { provider: 'claude' },
    )
    // ⛔ What `main` draws: no *Always allow*, no line.
    const [line] = textsOf(html, 'permission-does-allow_always')
    expect(line).toBe(
      `${keptLine('Bash(rm -f zz736.txt)', '/tmp/x/home/settings.json')}; for this conversation it also covers: working in /tmp/y; ${RM_ALSO}`,
    )
    expect(line).toBe(
      keptLineBy(
        since739.keptGrantOf({
          availableDecisions: RM_OFFER,
          grants: RM_ELSEWHERE_GRANTS,
          cwd: '/tmp/x',
        })!,
      ),
    )
  })

  // 🔴 **739 review · re-aimed onto `740`'s MEASURED card** — this read a `make build` shape `740`
  // had in flight (its own rule, no wholesale grant); `740` landed, so the card is the one the REAL
  // adapter publishes ({@link MAKE_BUILD_GRANTS}). ⚑ Its point is kept: the file is the WIRE's —
  // one fact over, another project's file is printed instead, and neither is typed into a word.
  it('🔴 `740`’s measured card: a Claude rule kept in the project’s local settings is printed as the wire names it — and a press that installs nothing more says nothing more', async () => {
    const html = await card(
      wiredItem('claude', claudeCard('make build', MAKE_BUILD_OFFER, MAKE_BUILD_GRANTS)),
      { provider: 'claude' },
    )
    // ⛔ What `main` draws: no line to print it in.
    expect(textsOf(html, 'permission-does-allow_always')).toEqual([
      keptLine(MAKE_BUILD_SAID, FILE_740),
    ])
    expect(textsOf(html, 'permission-always-keeps')).toEqual([
      `beyond this conversation, its grant keeps: ${MAKE_BUILD_SAID} — in ${FILE_740}`,
    ])
    // ⚑ One fact over — another project's file on the same wire — is printed as the wire names it.
    const elsewhere = '/work/other/.claude/settings.local.json'
    const moved = await card(
      wiredItem(
        'claude',
        claudeCard('make build', MAKE_BUILD_OFFER, { ...MAKE_BUILD_GRANTS, alwaysFile: elsewhere }),
      ),
      { provider: 'claude' },
    )
    expect(textsOf(moved, 'permission-does-allow_always')).toEqual([
      keptLine(MAKE_BUILD_SAID, elsewhere),
    ])
    expect(words(moved)).not.toContain(FILE_740)
    // ⛔ Never `736`'s provider-home file typed into a word.
    expect(words(html)).not.toContain('/home/settings.json')
  })

  it('🔴 a card offering *Always allow* with NO grants on the wire draws it with the line that names no rule and no file — never an empty list', async () => {
    const offer: PermissionOutcome[] = ['allow', 'allow_always', 'deny', 'cancel']
    const html = await card(wiredItem('claude', claudeCard('make build', offer)), {
      provider: 'claude',
    })
    // ⛔ What `main` draws: no *Always allow*.
    expect(wordOn(html, 'allow_always')).toBe('Always allow')
    // ⚑ Once verbatim — and it IS the line a decision that omits `keeps` says (a double that lags).
    expect(textsOf(html, 'permission-does-allow_always')).toEqual([THE_KEPT_LINE])
    expect(textsOf(html, 'permission-does-allow_always')).toEqual([
      whatThisAnswerDoes(plain('allow_always')),
    ])
    // ⚠️ Absent is not "nothing" (`permission.ts`): the row says the request did not name them.
    expect(textsOf(html, 'permission-always-keeps')).toEqual([
      'beyond this conversation, its grant keeps: the provider’s own rule for this, which this request does not name — where, this request does not say',
    ])
    expect(words(html)).not.toMatch(/keeps: —|, in —| — ;/)
  })

  /**
   * 🔴 **`739` round 2 (#3) — a server's tool with no clean name is *this tool*, never a gap.** The
   * rule's server arm put `rule.tool` straight into the words, so the line under *Always allow* and
   * the `kept grant` row read *"every  call on github"*; `730` gave every other sentence on this card
   * *this tool* ({@link withNoToolName}).
   */
  it("🔴 a server’s tool the adapter could not clean (`''`): the line under *Always allow*, the `kept grant` row and Home’s scope say *every call to this tool on github* — never a gap", async () => {
    const one = captured.asks
    const file = keptFileOf(one)
    const nameless = withNoToolName(one.card)
    const html = await card(wiredItem('codex', nameless))
    // ⛔ What `main` draws: no *Always allow*, no line.
    expect(textsOf(html, 'permission-does-allow_always')).toEqual([
      keptLine(`every call to this tool on ${SERVER}`, file),
    ])
    expect(textsOf(html, 'permission-always-keeps')).toEqual([
      `beyond this conversation, its grant keeps: every call to this tool on ${SERVER} — in ${file}`,
    ])
    // ⚑ Home's row, off the same card through the one door, says the card's words.
    const record = createSessionRecord('sess_nameless')
    record.meta = { ...one.meta, sessionId: 'sess_nameless' }
    record.phase = 'open'
    acceptEvent(record, {
      sessionId: 'sess_nameless',
      ordinal: 0,
      at: AT,
      event: toWireEvent('codex', nameless) satisfies TranscriptEvent,
    })
    const row = homeRow(record)
    expect(row.scope).toContain(
      `beyond this conversation, its grant keeps: every call to this tool on ${SERVER} — in ${file}`,
    )
    expect(whatThisAnswerDoes(decisionFor(row, 'allow_always')!)).toBe(
      keptLine(`every call to this tool on ${SERVER}`, file),
    )
    // ⛔ No gap anywhere a person reads: *"every  call"*, *"on on"*, or an empty tool before *on*.
    for (const said of [words(html), row.scope.join('\n')]) {
      expect(said).not.toMatch(/ {2}|every call on| on on /)
    }
  })

  it('⚑ THE CONTROL — the same card with its tool named says the tool, and *this tool* nowhere', async () => {
    const html = await card(cardItem(captured.asks))
    // ⚑ The sentence both trees draw that names the tool — the wholesale grant's warning (`730`).
    expect(textsOf(html, 'permission-wide-warning')[0]).toContain(
      `every call to ${TOOL} on ${SERVER}`,
    )
    expect(words(html)).not.toContain('this tool')
  })

  it('🔴 a Codex command whose ONLY accept keeps its prefix rule draws *Always allow* and NO cannot-allow sentence — and its proposal says which answer keeps it', async () => {
    const one = captured.alwaysOnly
    const html = await card(cardItem(one))
    const file = keptFileOf(one)
    // ⛔ What `main` draws: no button, and *"… BroBot does not offer that choice yet."*
    expect(count(html, 'permission-cannot-allow')).toBe(0)
    expect(buttonsOf(html)).toEqual(['allow_always', 'deny', 'cancel'])
    expect(wordOn(html, 'allow_always')).toBe('Always allow')
    expect(textsOf(html, 'permission-does-allow_always')).toEqual([
      keptLine(`commands starting with ${PREFIX.join(' ')}`, file),
    ])
    expect(textsOf(html, 'permission-always-keeps')).toEqual([
      `beyond this conversation, its grant keeps: commands starting with ${PREFIX.join(' ')} — in ${file}`,
    ])
    // ⚑ The proposal is not *"not applied here"* on the card whose Always allow applies it.
    expect(words(html)).not.toContain('proposed, not applied here')
    expect(textsOf(html, 'permission-proposed')).toEqual([
      `exec: ${PREFIX.join(' ')} — only Always allow keeps a rule here, the one under “kept grant”`,
    ])
  })

  it('⚑ THE CONTROL — the same command with no amendment offered: no *Always allow*, and its proposal is *not applied here*', async () => {
    const html = await card(cardItem(captured.noAmendment))
    expect(buttonsOf(html)).toEqual(['allow', 'deny', 'cancel'])
    expect(wordOn(html, 'allow')).toBe('Approve')
    expect(count(html, 'permission-always-keeps')).toBe(0)
    expect(count(html, 'permission-cannot-allow')).toBe(0)
    expect(words(html)).toContain(`proposed, not applied here exec: ${PREFIX.join(' ')}`)
  })

  it('⚑ `keeps` is read beside *Always allow* only — handed to another outcome it moves nothing', () => {
    const keeps: KeptGrant = {
      rules: 'Bash(make build)',
      file: FILE_740,
      alsoForThisConversation: null,
    }
    for (const outcome of ['allow', 'allow_for_session', 'deny', 'cancel'] as const) {
      expect(whatThisAnswerDoes({ ...plain(outcome), keeps }), outcome).toBe(
        whatThisAnswerDoes(plain(outcome)),
      )
    }
    expect(whatThisAnswerDoes({ ...plain('allow'), keeps })).toBe('the agent may do this once')
  })

  /**
   * 🔴 **739 review (findings 14 and 19) — *Always allow* is never the filled default.** 058 kept
   * the wholesale grant out of *"the filled primary style the approve buttons carry, so nothing
   * about it reads as the expected next click"*; a grant that outlives the conversation is drawn
   * the same way (`PermissionCard`'s `keptBeyond`). ⚠️ The always-only command card is the case it
   * protects: there *Always allow* is the ONE allowing button, and filled it would be the default.
   */
  it('🔴 *Always allow* is drawn OUTLINED — `approve-quiet`, never the filled `approve` — on Codex’s MCP card and on the always-only command card', async () => {
    for (const [name, one] of [
      ['the MCP card', captured.asks],
      ['the always-only command card', captured.alwaysOnly],
    ] as const) {
      const html = await card(cardItem(one))
      // ⛔ What `main` draws: no *Always allow* button at all — no classes to read.
      expect(classesOf(html, 'allow_always'), name).toContain('approve-quiet')
      expect(classesOf(html, 'allow_always'), name).not.toContain('approve')
      expect(classesOf(html, 'allow_always'), name).toContain('btn')
    }
  })

  it('⚑ THE CONTROL — the plain answer on the same request IS the filled `approve`: the MCP card’s *Allow once*, and the command with no amendment’s *Approve*', async () => {
    const mcp = await card(cardItem(captured.asks))
    expect(wordOn(mcp, 'allow')).toBe('Allow once')
    expect(classesOf(mcp, 'allow')).toContain('approve')
    expect(classesOf(mcp, 'allow')).not.toContain('approve-quiet')
    // ⚑ One fact over from the always-only card: the same command, offered a plain accept.
    const command = await card(cardItem(captured.noAmendment))
    expect(wordOn(command, 'allow')).toBe('Approve')
    expect(classesOf(command, 'allow')).toContain('approve')
    expect(classesOf(command, 'allow')).not.toContain('approve-quiet')
    // ⚑ …and the refusals keep their own style beside it.
    expect(classesOf(command, 'deny')).toContain('deny')
  })
})

// ─────────────────────────────────────────────────────────────────────────────────────────────
// §2 · Home
// ─────────────────────────────────────────────────────────────────────────────────────────────

describe('§2 · Home’s row offers *Always allow*, with the card’s own line', () => {
  // 🔴 743 · re-aimed — since `739` F-1 was ruled, the conversation's grant (*Allow for this
  // conversation*) follows the row on this surface too, so every list below ends with it.
  it('🔴 the MCP row offers *Allow once* · *Always allow* · *Deny* · *Cancel*, the line under *Always allow* is the card’s, and its scope says what is kept', async () => {
    const one = captured.asks
    const row = homeRow(recordOf(one))
    // ⛔ What `main` draws: *Allow once* · *Deny* · *Cancel*.
    expect(row.decisions.map((each) => each.label)).toEqual([
      'Allow once',
      'Always allow',
      'Deny',
      'Cancel',
      'Allow for this conversation',
    ])
    const always = decisionFor(row, 'allow_always')
    expect(always, 'the row offers no Always allow').toBeDefined()
    expect(always!.label).toBe(since739.ALWAYS_ALLOW)
    // ⚑ The card's small IS Home's sentence — one function, handed the same `keeps`.
    const cardHtml = await card(cardItem(one))
    expect(whatThisAnswerDoes(always!)).toBe(textsOf(cardHtml, 'permission-does-allow_always')[0])
    expect(whatThisAnswerDoes(always!)).toBe(mcpLine(keptFileOf(one)))
    // ⚑ …and the kept line in the row's scope, the card's `kept grant` row's words.
    expect(row.scope).toContain(mcpKept(keptFileOf(one)))
    const html = await renderHome(row)
    expect(permissionAnswers(html).map((one) => one.word)).toEqual([
      'Allow once',
      'Always allow',
      'Deny',
      'Cancel request',
      'Allow for this conversation',
    ])
    expect(permissionAnswers(html).map((one) => one.says)[1]).toBe(mcpLine(keptFileOf(one)))
    expect(words(html)).toContain(mcpKept(keptFileOf(one)))
  })

  it('⚑ THE CONTROL — the row for the card Codex offered no `always` keeps *Allow once* · *Deny* · *Cancel*, and no kept line', async () => {
    const row = homeRow(recordOf(captured.asksNoAlways))
    expect(row.decisions.map((each) => each.label)).toEqual([
      'Allow once',
      'Deny',
      'Cancel',
      'Allow for this conversation',
    ])
    expect(decisionFor(row, 'allow_always')).toBeUndefined()
    expect(row.scope.join('\n')).not.toContain('beyond this conversation')
    const html = await renderHome(row)
    expect(permissionAnswers(html).map((one) => one.word)).toEqual([
      'Allow once',
      'Deny',
      'Cancel request',
      'Allow for this conversation',
    ])
  })

  it('🔴 the always-only command row offers *Always allow* and says no cannot-allow sentence — its proposal says which answer keeps it', async () => {
    const one = captured.alwaysOnly
    const row = homeRow(recordOf(one))
    // ⛔ What `main` draws: *Deny* · *Cancel*, under *"… BroBot does not offer that choice yet."*
    expect(row.noPositive).toBeNull()
    expect(row.decisions.map((each) => each.label)).toEqual(['Always allow', 'Deny', 'Cancel'])
    expect(whatThisAnswerDoes(decisionFor(row, 'allow_always')!)).toBe(
      keptLine(`commands starting with ${PREFIX.join(' ')}`, keptFileOf(one)),
    )
    expect(row.scope).toContain(
      `proposed for future exec: ${PREFIX.join(' ')} — only Always allow keeps a rule here, the one said above`,
    )
    const html = await renderHome(row)
    expect(count(html, 'permission-cannot-allow')).toBe(0)
    expect(permissionAnswers(html).map((one) => one.word)).toEqual([
      'Always allow',
      'Deny',
      'Cancel turn',
    ])
  })

  it('⚑ THE CONTROL — the same command with no amendment offered keeps *Allow* and its proposal *not applied by any answer here*', () => {
    const row = homeRow(recordOf(captured.noAmendment))
    expect(row.decisions.map((each) => each.label)).toEqual(['Allow', 'Deny', 'Cancel'])
    expect(row.scope).toContain(
      `proposed for future exec, not applied by any answer here: ${PREFIX.join(' ')}`,
    )
  })

  it('🔴 pressed from Home, *Always allow* sends the plain outcome — rebuilt off a Vue-deep world, carried by the wire, and nothing it only SAYS goes with it', () => {
    const row = homeRow(recordOf(captured.asks))
    const always = decisionFor(row, 'allow_always')
    // ⛔ What `main` offers: no such decision to press.
    expect(always, 'the row offers no Always allow').toBeDefined()
    // ⚑ As the person's queue holds it — a deep `ref`, so every object on it is a Proxy.
    const world = ref({ decisions: [always!] })
    const answer = answerFor(world.value.decisions[0]!)
    expect(answer).toEqual({ permission: { outcome: 'allow_always' } })
    expect(asTheWireWouldCarry('739 · Always allow from Home', answer)).toEqual({
      permission: { outcome: 'allow_always' },
    })
    expect(JSON.stringify(answer)).not.toContain('keeps')
  })

  it('⚑ THE CONTROL — *Allow once* from the same row sends its own plain outcome', () => {
    const row = homeRow(recordOf(captured.asks))
    const once = decisionFor(row, 'allow')
    expect(once).toBeDefined()
    const world = ref({ decisions: [once!] })
    expect(
      asTheWireWouldCarry('739 · Allow once from Home', answerFor(world.value.decisions[0]!)),
    ).toEqual({ permission: { outcome: 'allow' } })
  })
})

// ─────────────────────────────────────────────────────────────────────────────────────────────
// §3 · the person's queue
// ─────────────────────────────────────────────────────────────────────────────────────────────

describe('§3 · the person’s queue offers *Always allow* with the same line', () => {
  // 🔴 743 · re-aimed — since `739` F-1 was ruled, the conversation's grant (*Allow for this
  // conversation*) follows the row on this surface too, so every list below ends with it.
  afterEach(() => {
    usePersonsQueue().forget()
  })

  it('🔴 the queue’s row for the MCP card offers *Always allow*, under the line the card and Home say', async () => {
    const one = captured.asks
    const live = homeRow(recordOf(one))
    const row = supplyPermissionQueue([live], AT).find((each) => each.key === live.key)
    expect(row, 'the person’s queue drew no row').toBeDefined()
    const answers = permissionAnswers(await render(PersonsQueue, {}))
    // ⛔ What `main` draws: *Allow once* · *Deny* · *Cancel* — the request's own two first, then the
    // broader choices under more options, in the card's order.
    expect(answers.map((each) => each.word)).toEqual([
      'Allow once',
      'Always allow',
      'Deny',
      'Cancel request',
      'Allow for this conversation',
    ])
    expect(answers.find((each) => each.word === 'Always allow')?.says).toBe(
      mcpLine(keptFileOf(one)),
    )
  })

  it('⚑ THE CONTROL — the row for the card Codex offered no `always` keeps its three answers', async () => {
    const live = homeRow(recordOf(captured.asksNoAlways))
    supplyPermissionQueue([live], AT)
    const answers = permissionAnswers(await render(PersonsQueue, {}))
    expect(answers.map((each) => each.word)).toEqual([
      'Allow once',
      'Deny',
      'Cancel request',
      'Allow for this conversation',
    ])
    expect(answers[0]?.says).toBe(whatThisAnswerDoes(plain('allow')))
  })
})
