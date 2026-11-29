import type { TranscriptEvent } from '../src/shared/conversation-events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect } from 'vitest'
import { createSSRApp, h } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { boundPermissionDetail } from '../../../packages/runtime/src/events'
import type { PermissionOutcome, RuntimeEvent } from '@brobot2/runtime'
import {
  codexElicitation,
  codexToolApproval,
  codexToolApprovalDetail,
  externalMcpElicitationPrompt,
  serverAsks,
} from '../../../packages/runtime/src/codex/external-mcp'
import { persistenceOf, publishedOffer } from '../../../packages/runtime/src/permission'
import { wordsForACard } from '../../../packages/runtime/src/words-on-a-card'
import { toWireEvent } from '../src/main/runtime/event-wire'
import AttentionQueue from '../src/renderer/src/components/AttentionQueue.vue'
import PermissionCard from '../src/renderer/src/components/PermissionCard.vue'
import { attentionQueue, type AttentionRequest } from '../src/renderer/src/lib/attention'
import { permissionDecisionFor } from '../src/renderer/src/lib/permission-offer'
import {
  acceptEvent,
  createSessionRecord,
  type SessionRecord,
} from '../src/renderer/src/lib/session-record'
import {
  applyEvent,
  createTranscript,
  type PermissionItem,
} from '../src/renderer/src/lib/transcript'
import { type AttentionDecision } from '../src/renderer/src/lib/user-input-offer'
import { type CreatedSession, type RuntimeEventMessage } from '../src/shared/runtime-ipc'
import {
  aHostOverScriptedCodex,
  waitFor,
  Window,
  type ScriptedAppServer,
} from './lib/scripted-codex-host'

/**
 * What main sends when Codex asks to run an MCP tool, captured once per file from a scripted Codex
 * host, and the helpers that render the card, Home’s row and the person’s queue.
 */

export const AT = 1_700_000_000_000

/* ------------------------------------------------------------------ the frames Codex sends */

export const SERVER = 'github'
export const TOOL = 'create_issue'
/** ⚑ Codex's own question, in the template `probe:codex-mcp-tool-approval` measured on 0.146.0. */
const QUESTION = `Allow the ${SERVER} MCP server to run tool "${TOOL}"?`

export const TITLE = 'A resumed conversation is drawn as ended'
/** ⚑ A body as a model writes one — several lines, and a long unbroken link at the end. */
export const BODY =
  'When a conversation is resumed after the app quit, the rail draws it as ended.\n\n' +
  'Steps:\n1. Start a Codex conversation\n2. Quit BroBot while it runs\n3. Launch it again\n\n' +
  `Seen at https://github.com/demo-org/notes-app/issues?q=is%3Aopen+label%3Arail+${'resume-after-quit-'.repeat(12)}`
export const PARAMS: Record<string, string> = {
  repo: 'demo-org/notes-app',
  title: TITLE,
  body: BODY,
}

/** Codex's native approval frame for a registered server and three tool parameters. */
export const codexAsks = (
  params: Record<string, string> = PARAMS,
  persist: readonly string[] = ['session', 'always'],
): Record<string, unknown> => ({
  serverName: SERVER,
  mode: 'form',
  _meta: {
    codex_approval_kind: 'mcp_tool_call',
    tool_name: TOOL,
    persist,
    tool_description: 'Create a new issue in a GitHub repository',
    tool_params: params,
    tool_params_display: Object.entries(params).map(([name, value]) => ({
      name,
      value,
      display_name: name,
    })),
  },
  message: QUESTION,
  requestedSchema: { type: 'object', properties: {} },
})

/** ⚑ The item Codex starts for the call before it asks — what ties the card to Codex (`723`). */
const theCall = (params: Record<string, string>): Record<string, unknown> => ({
  item: {
    type: 'mcpToolCall',
    id: 'call_1',
    server: SERVER,
    tool: TOOL,
    status: 'inProgress',
    arguments: params,
    appContext: null,
    result: null,
    error: null,
    durationMs: null,
  },
})

/** ⚑ A body too long to list — `wordsForACard` drops it, and the parameters after it are counted. */
const TOO_MUCH: Record<string, string> = {
  repo: 'demo-org/notes-app',
  body: 'x'.repeat(70_000),
  title: TITLE,
}

/** ⚑ A server's own `url` elicitation — main's own fixture (`a-press-that-stops-nothing-says-so`). */
export const A_SERVER_ASKS = {
  serverName: 'kibana',
  mode: 'url',
  _meta: null,
  message: 'Sign in here first.',
  url: 'https://example.invalid/auth',
  elicitationId: 'e1',
}

/* ------------------------------------------------------------------ what main's host sends */

type PermissionRequest = Extract<RuntimeEvent, { type: 'permission_request' }>

interface Captured {
  /** The host's own echo of the conversation — what a record's `meta` holds. */
  readonly meta: CreatedSession
  /** Every message the window was sent for this conversation, in order. */
  readonly messages: RuntimeEventMessage[]
  /** The card among them. */
  readonly card: PermissionRequest
  /** ⚑ 736 · the conversation's provider home, as the host handed it to the app-server — where an *Always allow* is kept. */
  readonly home: string
}

export const captured: Record<
  | 'asks'
  | 'asksOnce'
  | 'asksTooMuch'
  | 'asksOneUnlisted'
  | 'pressedWide'
  | 'serverNoTurn'
  | 'serverItsTurn',
  Captured
> = {} as never

/**
 * ⚑ **Every card below, as main's host SENT it** — one conversation per frame, each on its own
 * scripted app-server, run once and torn down before any test reads it.
 */
export async function captureTheCards(): Promise<void> {
  const userData = mkdtempSync(join(tmpdir(), 'brobot2-730-mcp-'))
  const root = mkdtempSync(join(tmpdir(), 'brobot2-730-mcp-root-'))
  const window = new Window('webContents:1')
  const { host, db, servers } = aHostOverScriptedCodex(userData, { interruptWaitMs: 40 })
  const cardsOf = (sessionId: string): PermissionRequest[] =>
    window.messages
      .filter((message) => message.sessionId === sessionId)
      .map((message) => message.event)
      .filter((event): event is PermissionRequest => event.type === 'permission_request')

  const capture = async (
    raise: (server: ScriptedAppServer) => void,
    press?: (sessionId: string, requestId: string) => Promise<void>,
  ): Promise<Captured> => {
    const meta = await host.createSession(
      { provider: 'codex', approvalMode: 'ask', cwd: root },
      window,
    )
    const server = servers.at(-1)
    if (server === undefined) throw new Error('no app-server was opened')
    await host.send(meta.sessionId, 'file the bug you found', window)
    await waitFor(() => server.sent('turn/start').length === 1, 'the first turn')
    await new Promise((resolve) => setTimeout(resolve, 20))
    raise(server)
    await waitFor(() => cardsOf(meta.sessionId).length === 1, 'the card')
    const card = cardsOf(meta.sessionId)[0]!
    if (press !== undefined) {
      const before = window.messages.length
      await press(meta.sessionId, card.id)
      await waitFor(
        () =>
          window.messages
            .slice(before)
            .some(
              (message) =>
                message.sessionId === meta.sessionId && message.event.type === 'user_decision',
            ),
        'the decision',
      )
    }
    return {
      meta,
      messages: window.messages.filter((message) => message.sessionId === meta.sessionId),
      card,
      home: server.home,
    }
  }

  const codexAsking =
    (params: Record<string, string>, persist?: readonly string[]) =>
    (server: ScriptedAppServer): void => {
      server.announce('item/started', theCall(params))
      server.raise(60, 'mcpServer/elicitation/request', codexAsks(params, persist))
    }

  try {
    captured.asks = await capture(codexAsking(PARAMS))
    captured.asksOnce = await capture(codexAsking(PARAMS, ['always']))
    captured.asksTooMuch = await capture(codexAsking(TOO_MUCH))
    // ⚑ **730 review · one parameter the adapter could not list, in a call short enough to hold
    // whole**: a value that cleans to nothing (`wordsForACard` → `null`) is counted, not listed
    // (`displayedParameters`), and the block — the call's own `tool_params` — still holds it.
    captured.asksOneUnlisted = await capture(codexAsking({ ...PARAMS, note: '   ' }))
    captured.pressedWide = await capture(codexAsking(PARAMS), async (sessionId, requestId) => {
      await host.respondPermission(
        sessionId,
        requestId,
        { outcome: 'allow_all_for_session' },
        window,
      )
    })
    captured.serverNoTurn = await capture((server) =>
      server.raise(50, 'mcpServer/elicitation/request', { ...A_SERVER_ASKS, turnId: null }),
    )
    captured.serverItsTurn = await capture((server) =>
      server.raise(51, 'mcpServer/elicitation/request', A_SERVER_ASKS),
    )
  } finally {
    await host.closeAll()
    db.close()
    for (const dir of [userData, root]) rmSync(dir, { recursive: true, force: true })
  }
}

/* ------------------------------------------------------------------ the composers (the DOM suite's double) */

/**
 * The private aToolApprovalCard assembly, built here because a browser cannot run the host.
 * §0 compares it with the actual host card: R95's Always allow, each standing rule/file in
 * scope.grants, the exact listedAs fact, and R97's cancel marker must agree.
 */
export function composedToolCard(
  frame: Record<string, unknown>,
  id: string,
  home: string,
): PermissionRequest {
  const approval = codexToolApproval(frame)
  if (approval === null || approval.tool === null) throw new Error('not Codex’s approval')
  const claimed = { ...approval, tool: approval.tool }
  const offer = publishedOffer([
    'allow',
    ...(approval.offersSession ? (['allow_all_for_session'] as const) : []),
    ...(approval.offersAlways ? (['allow_always'] as const) : []),
  ])
  const summary = wordsForACard(approval.question)
  const tool = wordsForACard(claimed.tool) ?? ''
  const listedAs = `mcp__${approval.serverName}__${approval.tool}`
  const rule = { kind: 'tool' as const, tool, server: approval.serverName, listedAs }
  const grants = {
    ...(approval.offersSession ? { allow_all_for_session: [rule] } : {}),
    ...(approval.offersAlways
      ? // ⚑ The file's name typed, not imported: a double that imported it would not load on
        // `main`, and §0's flips would be RED by a missing module rather than by what they assert.
        { allow_always: [rule], alwaysFile: join(home, 'brobot-kept-tool-approvals.json') }
      : {}),
  }
  return {
    type: 'permission_request',
    id,
    kind: 'command',
    action: tool,
    ...boundPermissionDetail(codexToolApprovalDetail(claimed)),
    ...(summary === null ? {} : { summary }),
    cancelStopsNothing: true,
    mcpToolCall: {
      server: approval.serverName,
      tool,
      parameters: [...approval.parameters],
      ...(approval.parametersOmitted > 0 ? { parametersOmitted: approval.parametersOmitted } : {}),
    },
    scope: {
      paths: [],
      networkHosts: [],
      persistence: persistenceOf(offer),
      ...(Object.keys(grants).length === 0 ? {} : { grants }),
      amendments: [],
      availableDecisions: offer,
      underDisclosed: true,
      approvalMode: 'ask',
    },
  }
}

/**
 * ⚑ The server's own `url` card from the same composers, with R81's marker as the adapter spreads
 * it — ⚑ 736 · R97: on every such card now, whether or not its frame named a turn.
 */
export function composedServerCard(id: string): PermissionRequest {
  const elicitation = codexElicitation(A_SERVER_ASKS)
  if (elicitation === null) throw new Error('not an elicitation')
  // ⚑ W4.28 — a url request whose link the card shows offers *I opened it* (`allow`).
  const offer = publishedOffer(['allow'])
  return {
    type: 'permission_request',
    id,
    kind: 'command',
    action: elicitation.serverName,
    ...boundPermissionDetail(externalMcpElicitationPrompt(elicitation)),
    cancelStopsNothing: true,
    // ⚑ 728 · R93 — a server's own request says whose it is (and, since provider follow-ups 1, the
    // page its url request asks for).
    mcpServerAsks: serverAsks(elicitation),
    scope: {
      paths: [],
      networkHosts: [],
      persistence: persistenceOf(offer),
      amendments: [],
      availableDecisions: offer,
      underDisclosed: true,
      approvalMode: 'ask',
    },
  }
}

/* ------------------------------------------------------------------ folding and reading */

/** ⚑ The conversation as the window's store holds it: the host's meta, every message folded. */
export function recordOf(one: Captured): SessionRecord {
  const record = createSessionRecord(one.meta.sessionId)
  record.meta = one.meta
  record.phase = 'open'
  for (const message of one.messages) acceptEvent(record, message)
  return record
}

/** ⚑ A card one fact over — changed on the captured card, then sent through main's wire and the fold. */
export function wiredItem(event: PermissionRequest, ...more: TranscriptEvent[]): PermissionItem {
  const state = createTranscript()
  applyEvent(state, toWireEvent('codex', event) satisfies TranscriptEvent, AT)
  for (const next of more) applyEvent(state, next, AT)
  const item = state.items.find((one) => one.kind === 'permission')
  if (item?.kind !== 'permission') throw new Error('the fold made no permission card')
  return item
}

/** ⚑ The card the conversation holds for its one request. */
export function cardItem(one: Captured): PermissionItem {
  const item = recordOf(one).transcript.items.find((each) => each.kind === 'permission')
  if (item?.kind !== 'permission') throw new Error('the fold made no permission card')
  return item
}

/** ⚑ The captured card without one field — the world before `723`, or a card that is not this one. */
export function without<K extends 'mcpToolCall' | 'cancelStopsNothing' | 'mcpServerAsks'>(
  card: PermissionRequest,
  key: K,
): PermissionRequest {
  const copy: Record<string, unknown> = { ...card }
  delete copy[key]
  return copy as PermissionRequest
}

export const render = (component: unknown, props: Record<string, unknown>): Promise<string> =>
  renderToString(createSSRApp({ render: () => h(component as never, props) }))

export const card = (item: PermissionItem, over: Record<string, unknown> = {}): Promise<string> =>
  render(PermissionCard, { item, ...over })

/** ⚑ What a person reads — the templates carry their reasoning inline, as comments. */
export const shown = (markup: string): string => markup.replace(/<!--[\s\S]*?-->/g, '')

export const decode = (text: string): string =>
  text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')

/** ⚑ The text a person can read, tags removed and whitespace folded. */
export const words = (markup: string): string =>
  decode(shown(markup).replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim()

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** ⚑ Every text a `data-cy` element holds, decoded, in document order — the element's own text only. */
export const textsOf = (markup: string, cy: string): string[] =>
  [
    ...shown(markup).matchAll(new RegExp(`data-cy="${escapeRegExp(cy)}"[^>]*>([\\s\\S]*?)</`, 'g')),
  ].map((one) => decode(one[1]!.trim()).replace(/\s+/g, ' '))

/** ⚑ Where an element starts in the markup, or `-1`. */
export const at = (markup: string, cy: string): number => shown(markup).indexOf(`data-cy="${cy}"`)

/** ⚑ The word on a card's button for one outcome — its `<strong>` — or `undefined` when there is none. */
export function wordOn(markup: string, outcome: PermissionOutcome): string | undefined {
  const button = new RegExp(`data-cy="permission-${outcome}"[^>]*>([\\s\\S]*?)</button>`).exec(
    shown(markup),
  )?.[1]
  const strong =
    button === undefined ? undefined : /<strong[^>]*>([\s\S]*?)<\/strong>/.exec(button)?.[1]
  return strong === undefined ? undefined : decode(strong.trim())
}

/** ⚑ The outcomes a card draws a button for, in document order — ⚑ 736: `allow_always` looked for too. */
export const buttonsOf = (markup: string): string[] =>
  [
    ...shown(markup).matchAll(
      /data-cy="permission-(allow|allow_for_session|allow_all_for_session|allow_always|deny|cancel)"/g,
    ),
  ].map((one) => one[1]!)

/**
 * ⚑ **739 · the markup without the elements that carry R95's *always*** — the *Always allow* button
 * (its word and its line) and, on the card, the offer's `persistence` (which summarises it) — so a
 * *"no always"* reading can be aimed at everything else, where R80 still forbids it. ⚠️ Read as
 * WORDS (`words`), never as markup: the `kept grant` row's own hook is `permission-always-keeps`.
 */
export const withoutR95 = (markup: string): string =>
  shown(markup)
    .replace(/<button[^>]*data-cy="permission-allow_always"[\s\S]*?<\/button>/g, '')
    .replace(/<dd[^>]*data-cy="permission-persistence"[^>]*>[\s\S]*?<\/dd>/g, '')

/** ⚑ The kind chip in the card's frozen header. */
export const kindOf = (markup: string): string | undefined =>
  /class="kind"[^>]*>([^<]*)</.exec(shown(markup))?.[1]?.trim()

/** ⚑ A decision exactly as the card's own `saysOf` hands it over, for an unmarked outcome. */
export const plain = (
  outcome: PermissionOutcome,
): Extract<AttentionDecision, { kind: 'permission' }> => ({
  kind: 'permission',
  label: outcome,
  decision: permissionDecisionFor(outcome),
})

/** ⚑ R81's words, pinned once as the ruling fixed them (`the request is cancelled; the turn is not asked to stop`). */
// ⚑ 736 · R97 — *"the request is cancelled and the turn runs on"*, and R81's negation kept.
export const R81_WORDS = 'the request is cancelled and the turn runs on — it is not asked to stop'

/** ⚑ The row Home draws for the conversation, off the real projection. */
export function homeRow(record: SessionRecord): AttentionRequest {
  const rows = attentionQueue([record], () => 'waiting: permission')
  expect(rows, 'the projection produced no row').toHaveLength(1)
  return rows[0]!
}

/** ⚑ A record holding one card, folded by `acceptEvent` from a message the host could send. */
export function recordHolding(meta: CreatedSession, event: PermissionRequest): SessionRecord {
  const record = createSessionRecord(meta.sessionId)
  record.meta = meta
  record.phase = 'open'
  acceptEvent(record, {
    sessionId: meta.sessionId,
    ordinal: 0,
    at: AT,
    event: toWireEvent('codex', event) satisfies TranscriptEvent,
  })
  return record
}

export const renderHome = (row: AttentionRequest): Promise<string> =>
  render(AttentionQueue, { requests: [row], now: AT + 60_000 })
