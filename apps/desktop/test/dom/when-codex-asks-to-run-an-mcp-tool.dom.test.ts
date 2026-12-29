import type { TranscriptEvent } from '../../src/shared/conversation-events'
import { asItIsSent } from '../../src/renderer/src/lib/text-as-it-is-sent'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { page } from 'vitest/browser'
import { nextTick } from 'vue'
// ⚠️ **The modules, not the package barrel.** `@brobot2/runtime`'s index pulls in the adapters and
// with them `node:fs`, which Vite externalises for the browser — so importing from the barrel takes
// this whole file down at load. These four import nothing but zod and each other.
import {
  beyondTheCard,
  codexElicitation,
  codexToolApproval,
  codexToolApprovalDetail,
  externalMcpElicitationPrompt,
} from '../../../../packages/runtime/src/codex/external-mcp'
import { boundPermissionDetail } from '../../../../packages/runtime/src/events'
import { persistenceOf, publishedOffer } from '../../../../packages/runtime/src/permission'
import { wordsForACard } from '../../../../packages/runtime/src/words-on-a-card'
import AttentionQueue from '../../src/renderer/src/components/AttentionQueue.vue'
import PermissionCard from '../../src/renderer/src/components/PermissionCard.vue'
import { attentionQueue, type AttentionRequest } from '../../src/renderer/src/lib/attention'
import * as since730 from '../../src/renderer/src/lib/permission-offer'
import { acceptEvent, createSessionRecord } from '../../src/renderer/src/lib/session-record'
import { answerTheCatalogue } from './answered-catalogue'
import {
  applyEvent,
  createTranscript,
  type PermissionItem,
} from '../../src/renderer/src/lib/transcript'
import type { RuntimeEventMessage } from '../../src/shared/runtime-ipc'
import { assertDrawn, clipsOf, describeClip, drawnReady, lineCount } from './drawn'
import { CODEX_META } from './conversation-records'
import { mount, visible, type Mounted, permissionButtons, windowCleanup } from './harness'

/**
 * When Codex asks to run an MCP tool, drawn in a real engine at the transcript's width: what is
 * asked, every parameter, and the answers in their places, on the card and on Waiting on you. What
 * main sends is pinned in `when-codex-asks-to-run-an-mcp-tool.render.test.ts`; the cards here are
 * built from the same composers.
 */

afterEach(windowCleanup())

const AT = 1_700_000_000_000
/** ⚑ The window: the rail (208) beside a conversation pane (972). */
const WINDOW_W = 1180
const PANE_W = 972
/** ⚑ The transcript's reading measure — `--measure-message`, the width a card is drawn at. */
const MEASURE = 760

/* ------------------------------------------------------------------ the frames Codex sends */

const SERVER = 'github'
const TOOL = 'create_issue'
/** The tool as main says it to a person. */
const SAID = 'Create issue, with github'
const TITLE = 'A resumed conversation is drawn as ended'
const BODY =
  'When a conversation is resumed after the app quit, the rail draws it as ended.\n\n' +
  'Steps:\n1. Start a Codex conversation\n2. Quit BroBot while it runs\n3. Launch it again\n\n' +
  `Seen at https://github.com/demo-org/notes-app/issues?q=is%3Aopen+label%3Arail+${'resume-after-quit-'.repeat(12)}`
const PARAMS: Record<string, string> = { repo: 'demo-org/notes-app', title: TITLE, body: BODY }

/** ⚑ Codex's own approval of an MCP tool call, in the measured shape (see the render suite). */
const CODEX_ASKS = {
  serverName: SERVER,
  mode: 'form',
  _meta: {
    codex_approval_kind: 'mcp_tool_call',
    tool_name: TOOL,
    persist: ['session', 'always'],
    tool_description: 'Create a new issue in a GitHub repository',
    tool_params: PARAMS,
    tool_params_display: Object.entries(PARAMS).map(([name, value]) => ({
      name,
      value,
      display_name: name,
    })),
  },
  message: `Allow the ${SERVER} MCP server to run tool "${TOOL}"?`,
  requestedSchema: { type: 'object', properties: {} },
}

/** ⚑ A server's own `url` elicitation — main's own fixture (`a-press-that-stops-nothing-says-so`). */
const A_SERVER_ASKS = {
  serverName: 'kibana',
  mode: 'url',
  _meta: null,
  message: 'Sign in here first.',
  url: 'https://example.invalid/auth',
  elicitationId: 'e1',
}

type PermissionRequest = Extract<TranscriptEvent, { type: 'permission_request' }>

/** ⚑ `aToolApprovalCard`'s assembly, from the exported composers — pinned by the render suite's §0. */
function codexToolCard(): PermissionRequest {
  const approval = codexToolApproval(CODEX_ASKS)
  if (approval === null || approval.tool === null) throw new Error('not Codex’s approval')
  const claimed = { ...approval, tool: approval.tool }
  // ⚑ 736 · R95 — *Always allow* where Codex offers `always`, as `aToolApprovalsPositives` builds it
  // (in the offer; drawn on every surface since `739`). ⚠️ No `scope.grants` here, so its line is
  // the one for a card that names no rule (see the header).
  const offer = publishedOffer([
    'allow',
    ...(approval.offersSession ? (['allow_all_for_session'] as const) : []),
    ...(approval.offersAlways ? (['allow_always'] as const) : []),
  ])
  const summary = wordsForACard(approval.question)
  const tool = wordsForACard(claimed.tool) ?? ''
  return {
    type: 'permission_request',
    id: 'number:60',
    kind: 'command',
    toolSaid: SAID,
    action: tool,
    ...boundPermissionDetail(codexToolApprovalDetail(claimed)),
    ...(summary === null ? {} : { summary }),
    mcpToolCall: {
      server: approval.serverName,
      tool,
      parameters: [...approval.parameters],
      ...(approval.listsTheWholeCall ? { listsTheWholeCall: true as const } : {}),
    },
    // ⚑ 736 · R97 — every elicitation card's Cancel is the provider's cancel and nothing more.
    cancelStopsNothing: true,
    scope: {
      paths: [],
      networkHosts: [],
      persistence: persistenceOf(offer),
      amendments: [],
      availableDecisions: offer,
      ...beyondTheCard(claimed),
      approvalMode: 'ask',
    },
  }
}

/** ⚑ The same request with no `mcpToolCall` — a plain command card, one fact over. */
function plainCommandCard(): PermissionRequest {
  const { mcpToolCall: _dropped, toolSaid: _words, ...rest } = codexToolCard()
  void [_dropped, _words]
  return rest
}

/**
 * ⚑ The server's own `url` card. ⚑ 736 · R97 — R81's marker on it whether or not its frame named a
 * turn (until `736` only a turnless frame's); `turnless` still picks the frame and the id.
 */
function serverCard(turnless: boolean): PermissionRequest {
  const elicitation = codexElicitation({ ...A_SERVER_ASKS, turnId: turnless ? null : 'tn_1' })
  if (elicitation === null) throw new Error('not an elicitation')
  const offer = publishedOffer([])
  return {
    type: 'permission_request',
    id: turnless ? 'number:50' : 'number:51',
    kind: 'command',
    action: elicitation.serverName,
    ...boundPermissionDetail(externalMcpElicitationPrompt(elicitation)),
    cancelStopsNothing: true as const,
    scope: {
      paths: [],
      networkHosts: [],
      persistence: persistenceOf(offer),
      amendments: [],
      availableDecisions: offer,
      noPositiveBecause: 'could-not-represent-the-answers',
      underDisclosed: true,
      approvalMode: 'ask',
    },
  }
}

/* ------------------------------------------------------------------ mounting */

/** ⚑ The card the fold makes of one request. */
function folded(event: PermissionRequest): PermissionItem & { at: number } {
  const state = createTranscript()
  applyEvent(state, event, AT)
  const item = state.items.find((one) => one.kind === 'permission')
  if (item?.kind !== 'permission') throw new Error('the fold made no permission card')
  return { ...item, at: AT }
}

/**
 * ⚑ **One card at the transcript's measure**, in a window as wide as the app's, laid out as the
 * transcript lays it — a block in a column, so the card takes the whole measure rather than its
 * content's width.
 */
async function aCard(
  event: PermissionRequest,
  provider: 'codex' | null = 'codex',
): Promise<Mounted> {
  await page.viewport(WINDOW_W, 900)
  const m = mount(
    PermissionCard,
    { item: folded(event), provider },
    { width: MEASURE, height: 900 },
  )
  m.host.style.display = 'block'
  await nextTick()
  await drawnReady()
  // ⚑ The whole card in the window — a photograph of this mount shows every button.
  expect(m.q('permission-card').getBoundingClientRect().bottom).toBeLessThanOrEqual(900)
  return m
}

/** ⚑ Home's row for a request, through the real projection over a record folded by `acceptEvent`. */
function homeRow(event: PermissionRequest): AttentionRequest {
  const record = createSessionRecord('sess_home')
  record.meta = { ...CODEX_META, sessionId: 'sess_home' }
  record.phase = 'open'
  acceptEvent(record, { sessionId: 'sess_home', ordinal: 0, at: AT, event } as RuntimeEventMessage)
  const rows = attentionQueue([record], () => 'waiting: permission')
  expect(rows, 'the projection produced no row').toHaveLength(1)
  return rows[0]!
}

/** ⚑ Home's queue, as wide as the page beside the rail. */
async function home(row: AttentionRequest): Promise<Mounted> {
  await page.viewport(WINDOW_W, 900)
  const m = mount(AttentionQueue, { requests: [row], now: AT + 60_000 }, { width: PANE_W })
  await nextTick()
  await drawnReady()
  // In a list the wider answers wait behind one press.
  m.q('permission-more-answers').click()
  await nextTick()
  return m
}

const text = (el: Element): string => (el.textContent ?? '').replace(/\s+/g, ' ').trim()

/** ⚑ `a` ends at or above where `b` begins — read first, top to bottom. */
const above = (a: Element, b: Element): boolean =>
  a.getBoundingClientRect().bottom <= b.getBoundingClientRect().top + 0.5

/** ⚑ `a` is read before `b`: on an earlier line, or on the same line and to its left. */
const readBefore = (a: Element, b: Element): boolean => {
  const ra = a.getBoundingClientRect()
  const rb = b.getBoundingClientRect()
  return ra.bottom <= rb.top + 0.5 || (ra.top < rb.bottom && ra.right <= rb.left + 0.5)
}

/**
 * ⚑ **739 · an element's text without the parts that carry R95's *always*** — the *Always allow*
 * button and the offer's `persistence` — read off a CLONE, so what is drawn is untouched.
 */
const textWithoutR95 = (el: Element): string => {
  const copy = el.cloneNode(true) as Element
  for (const r95 of copy.querySelectorAll(
    '[data-cy="permission-allow_always"], [data-cy="permission-persistence"]',
  ))
    r95.remove()
  return text(copy)
}

/** ⚑ The word on a card's button — its `<strong>`. */
const wordOf = (button: HTMLElement): string => text(button.querySelector('strong')!)

/** ⚑ Every clip of any reach — a value a person has to SCROLL sideways to read is not wrapped. */
const everyClip = (el: HTMLElement, m: Mounted): string[] => clipsOf(el, m.host).map(describeClip)

/* ------------------------------------------------------------------ §1 · the R80 card */

beforeAll(answerTheCatalogue)

/** What the conversation's grant for Codex's one tool says it covers. */
const THE_GRANT = `In this conversation, every time without asking: ${SAID}.`

describe('§1 · R80 — the card Codex raises before an MCP tool runs, at the transcript’s measure', () => {
  it('says that a yes covers more only where it does, and then what', async () => {
    const card = codexToolCard()
    const line = async (scope: Partial<PermissionRequest['scope']>) => {
      const m = await aCard({ ...card, scope: { ...card.scope, ...scope } })
      const said = m.all('permission-under-disclosed').map(text)
      m.unmount()
      return said
    }
    expect(await line({})).toEqual([])
    expect(await line({ underDisclosed: true })).toEqual(['Approval covers more than shown.'])
    expect(await line({ underDisclosed: true, uploadsFilesTo: 'OpenAI' })).toEqual([
      'If you approve, files named here may be uploaded to OpenAI.',
    ])
  })

  it('who wants what, the tool and every parameter are drawn whole; the long one wraps and is never cut', async () => {
    const m = await aCard(codexToolCard())
    expect(text(m.q('permission-wants'))).toBe(`The agent wants to use a tool: ${SAID}`)
    expect(m.all('permission-mcp-tool')).toEqual([])
    expect(m.all('permission-mcp-parameter-name').map(text)).toEqual(['repo', 'title'])
    expect(m.all('permission-mcp-parameter-value').map(text)).toEqual(['demo-org/notes-app', TITLE])
    const body = m.q('permission-detail')
    expect(text(body)).toBe(wordsForACard(BODY))
    for (const fact of [
      m.q('permission-wants'),
      ...m.all('permission-mcp-parameter-value'),
      body,
    ]) {
      expect(visible(fact), text(fact)).toBe(true)
      assertDrawn(fact, `“${text(fact).slice(0, 40)}”`, m.host)
    }
    const card = m.q('permission-card').getBoundingClientRect()
    expect(card.width).toBeGreaterThan(MEASURE - 1)
    // Text wrapping and its resulting edge depend on the Mac font used for this fit measurement.
    if (/mac/i.test(navigator.platform)) {
      expect(lineCount(body)).toBeGreaterThan(1)
      expect(everyClip(body, m)).toEqual([])
      expect(body.getBoundingClientRect().right).toBeLessThanOrEqual(card.right + 0.5)
    }
    expect(above(m.q('permission-mcp-call'), body)).toBe(true)
    expect(above(body, m.q('permission-allow'))).toBe(true)
    // The whole call, as the provider sent it, is one press away.
    const whole = m.q('permission-whole-call')
    expect(visible(whole)).toBe(false)
    m.q('permission-details').querySelector('summary')!.click()
    await nextTick()
    expect(visible(whole)).toBe(true)
    expect(text(m.q('permission-own-tool'))).toBe(TOOL)
    expect(visible(m.q('permission-own-tool'))).toBe(true)
    expect(whole.textContent).toBe(asItIsSent(`${TOOL} ${JSON.stringify(PARAMS)}`, TOOL))
  })

  it('Approve and Deny stand beside each other, the wider answers below: the conversation’s grant and the kept one on one line', async () => {
    const m = await aCard(codexToolCard())
    const row = (['allow', 'allow_always', 'deny', 'cancel'] as const).map((outcome) =>
      m.q(`permission-${outcome}`),
    )
    expect(row.map(wordOf)).toEqual(['Approve', 'Always allow', 'Deny', 'Cancel request'])
    for (const button of row) {
      expect(visible(button), wordOf(button)).toBe(true)
      assertDrawn(button.querySelector('strong')!, `the word on ${wordOf(button)}`, m.host)
    }
    const [allow, always, deny, cancel] = row
    expect(allow!.getBoundingClientRect().top).toBe(deny!.getBoundingClientRect().top)
    expect(readBefore(allow!, deny!)).toBe(true)
    expect(above(deny!, always!)).toBe(true)
    expect(above(always!, cancel!)).toBe(true)
    const wide = m.q('permission-allow_all_for_session')
    expect(wordOf(wide)).toBe('Allow for this conversation')
    expect(wordOf(wide)).toBe(since730.ALLOW_FOR_THIS_CONVERSATION)
    const says = m.q('permission-does-allow_all_for_session')
    expect(text(says)).toBe(THE_GRANT)
    expect(visible(says)).toBe(true)
    assertDrawn(says, 'the conversation’s grant', m.host)
    expect(wide.getBoundingClientRect().top).toBe(always!.getBoundingClientRect().top)
    expect(readBefore(wide, always!)).toBe(true)
    // ⚑ **The CONVERSATION's grant never says *always***, and nothing
    // on the card does but R95's own button and the offer's persistence (🔴 739 · re-aimed).
    const card = m.q('permission-card')
    expect(text(wide)).not.toMatch(/always/i)
    expect(textWithoutR95(card)).not.toMatch(/always/i)
    expect(text(card)).toMatch(/always/i)
    // ⚑ …the persistence it draws being that of the buttons drawn — since `739` the offer's own
    // `always`, beside the *Always allow* that makes it true.
    expect(text(m.q('permission-persistence'))).toBe('always')
  })

  it('⚑ THE CONTROL — the same request without `mcpToolCall` is a plain command card: *Approve*, and the tool’s wholesale grant in its own words', async () => {
    const m = await aCard(plainCommandCard())
    expect(m.all('permission-mcp-call')).toEqual([])
    expect(wordOf(m.q('permission-allow'))).toBe('Approve')
    // ⚑ 736 · R97 — the same elicitation request, so its Cancel is still the request's alone.
    expect(wordOf(m.q('permission-cancel'))).toBe('Cancel request')
    const wide = m.q('permission-allow_all_for_session')
    expect(wordOf(wide)).toBe('⚠ Allow all for this conversation')
    expect(visible(wide)).toBe(true)
    expect(text(m.q('permission-does-allow_all_for_session'))).toBe(
      `In this conversation: every ${TOOL} call. After a longer pause it asks again.`,
    )
  })
})

/* ------------------------------------------------------------------ §3 · the R81 card */

describe('§3 · R81 — the Cancel that cannot stop the turn says so, under its word', () => {
  it('🔴 *Cancel request*, and under it only what the press does — drawn whole; no *whole turn* on the card', async () => {
    const m = await aCard(serverCard(true))
    const cancel = m.q('permission-cancel')
    const line = m.q('permission-does-cancel')
    // ⛔ What `main` draws: *Cancel turn* over the whole-turn line.
    expect(text(m.q('permission-card'))).not.toContain('whole turn')
    expect(wordOf(cancel)).toBe('Cancel request')
    expect(wordOf(cancel)).toBe(since730.CANCEL_REQUEST)
    expect(text(line)).toBe('The agent goes on.')
    expect(cancel.contains(line)).toBe(true)
    expect(visible(line)).toBe(true)
    assertDrawn(line, 'R81’s line under Cancel request', m.host)
    expect(above(cancel.querySelector('strong')!, line)).toBe(true)
  })

  // ⚑ 736 · re-aimed, not flipped — the builder carries R97's marker (see §1's note).
  it('⚑ 736 · R97 — the same card from a frame that NAMED its turn says the same: *Cancel request*, and R81’s line', async () => {
    // ⛔ On `main` (`720`, R74): *Cancel turn* and the whole-turn line — this app asked that turn to
    // stop. R97: *"BroBot adds no stop of its own to a Cancel."*
    const m = await aCard(serverCard(false))
    const cancel = m.q('permission-cancel')
    expect(wordOf(cancel)).toBe('Cancel request')
    expect(text(m.q('permission-does-cancel'))).toBe('The agent goes on.')
    expect(visible(m.q('permission-does-cancel'))).toBe(true)
  })

  it('⚑ THE CONTROL — the same named-turn card WITHOUT the marker (a row written before `736`) draws *Stop the agent*', async () => {
    const unmarked = Object.fromEntries(
      Object.entries(serverCard(false)).filter(([key]) => key !== 'cancelStopsNothing'),
    ) as PermissionRequest
    const m = await aCard(unmarked)
    expect(wordOf(m.q('permission-cancel'))).toBe('Stop the agent')
    expect(m.all('permission-does-cancel')).toEqual([])
  })
})

/* ------------------------------------------------------------------ §4 · Home */

describe('§4 · Home — the same requests, in the same words', () => {
  // 🔴 743 · re-aimed — `739` F-1: *"Where Always allow is a one-click answer
  // (Home, the person's queue), Allow for this conversation is too."* It pinned the sentence saying
  // the grant was not offered here.
  it('🔴 the MCP row offers *Allow once*, and the grant, saying the tool and the server', async () => {
    const event = codexToolCard()
    const m = await home(homeRow(event))
    const words = permissionButtons(m.q('attention-request-sess_home')).map((button) =>
      button.querySelector<HTMLElement>('strong')!,
    )
    expect(words.map(text)).toEqual([
      'Approve',
      'Allow for this conversation',
      'Always allow',
      'Deny',
      'Cancel request',
    ])
    for (const word of words) expect(visible(word), text(word)).toBe(true)
    const says = m.q('permission-does-allow_all_for_session')
    expect(text(says)).toBe(THE_GRANT)
    expect(visible(says)).toBe(true)
    assertDrawn(says, 'the conversation’s grant', m.host)
    // 🔴 739 · re-aimed — R95's own button says *always*; nothing else on the row does (R80).
    expect(textWithoutR95(m.q('attention-request-sess_home'))).not.toMatch(/always/i)
    expect(text(m.q('attention-request-sess_home'))).toMatch(/always/i)
  })

  it('a plain command row has the same answers, the widest apart from them', async () => {
    const m = await home(homeRow(plainCommandCard()))
    expect(
      permissionButtons(m.q('attention-request-sess_home')).map((button) =>
        text(button.querySelector<HTMLElement>('strong')!),
      ),
    ).toEqual([
      'Approve',
      'Always allow',
      'Deny',
      'Cancel request',
      '⚠ Allow all for this conversation',
    ])
  })

  it('🔴 the R81 row’s Cancel says only what the press does — drawn under it, whole', async () => {
    const m = await home(homeRow(serverCard(true)))
    const buttons = permissionButtons(m.q('attention-request-sess_home'))
    expect(buttons.map((one) => text(one.querySelector('strong')!))).toEqual([
      'Deny',
      'Cancel request',
    ])
    const line = buttons[1]!.querySelector<HTMLElement>('small')!
    expect(text(line)).toBe('The agent goes on.')
    expect(visible(line)).toBe(true)
    assertDrawn(line, 'R81’s line on Home', m.host)
    expect(text(m.q('attention-request-sess_home'))).not.toContain('whole turn')
  })

  // ⚑ 736 · re-aimed, not flipped — the builder carries R97's marker (see §1's note).
  it('⚑ 736 · R97 — the row for the card that named its turn says R81’s line too', async () => {
    // ⛔ On `main` (`720`, R74): the whole-turn line.
    const m = await home(homeRow(serverCard(false)))
    const buttons = permissionButtons(m.q('attention-request-sess_home'))
    const line = buttons[1]!.querySelector<HTMLElement>('small')!
    expect(text(line)).toBe('The agent goes on.')
    expect(visible(line)).toBe(true)
  })
})
