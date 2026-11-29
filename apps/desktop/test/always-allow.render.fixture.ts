import type { TranscriptEvent } from '../src/shared/conversation-events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect } from 'vitest'
import { createSSRApp, h } from 'vue'
import { renderToString } from 'vue/server-renderer'
import type { PermissionOutcome, RuntimeEvent } from '@brobot2/runtime'
import { toWireEvent } from '../src/main/runtime/event-wire'
import AttentionQueue from '../src/renderer/src/components/AttentionQueue.vue'
import PermissionCard from '../src/renderer/src/components/PermissionCard.vue'
import { attentionQueue, type AttentionRequest } from '../src/renderer/src/lib/attention'
import { permissionDecisionFor, type KeptGrant } from '../src/renderer/src/lib/permission-offer'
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
import {
  whatThisAnswerDoes,
  type AttentionDecision,
} from '../src/renderer/src/lib/user-input-offer'
import {
  type ProviderAnswerAck,
  type CreatedSession,
  type RuntimeEventMessage,
} from '../src/shared/runtime-ipc'
import {
  aHostOverScriptedCodex,
  waitFor,
  Window,
  type ScriptedAppServer,
} from './lib/scripted-codex-host'

/**
 * What main sends for each permission card this suite draws, captured once per file from a scripted
 * Codex host, and the helpers that render a card, Home’s row and the person’s queue.
 */

export const AT = 1_700_000_000_000

/* ------------------------------------------------------------------ the frames Codex sends */

export const SERVER = 'github'
export const TOOL = 'create_issue'
const PARAMS: Record<string, string> = {
  repo: 'demo-org/notes-app',
  title: 'A resumed conversation is drawn as ended',
}

/** ⚑ Codex's own approval of an MCP tool call, in the measured shape (`730`'s `codexAsks`). */
const codexAsks = (persist: readonly string[]): Record<string, unknown> => ({
  serverName: SERVER,
  mode: 'form',
  _meta: {
    codex_approval_kind: 'mcp_tool_call',
    tool_name: TOOL,
    persist,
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
})

/** ⚑ The item Codex starts for the call before it asks — what ties the card to Codex (`723`). */
const THE_CALL = {
  item: {
    type: 'mcpToolCall',
    id: 'call_1',
    server: SERVER,
    tool: TOOL,
    status: 'inProgress',
    arguments: PARAMS,
    appContext: null,
    result: null,
    error: null,
    durationMs: null,
  },
}

/**
 * ⚑ **Codex's prefix-rule amendment, as it offers it** (`codex-runtime.test.ts`' `736` R95 case) —
 * the terminal's *"Yes, and don't ask again for commands that start with …"*.
 */
export const PREFIX = ['/usr/bin/touch', 'x']
const THE_AMENDMENT = { acceptWithExecpolicyAmendment: { execpolicy_amendment: PREFIX } }

/** ⚑ A server's own form with NO fields (`728`'s frame) — its Allow is its CLI's word. */
const A_ZERO_FIELD_FORM = {
  serverName: 'kibana',
  mode: 'form',
  _meta: null,
  message: 'May I read the logs index before I answer?',
  requestedSchema: { type: 'object', properties: {} },
}

/* ------------------------------------------------------------------ what main's host sends */

export type PermissionRequest = Extract<RuntimeEvent, { type: 'permission_request' }>

interface Captured {
  /** The host's own echo of the conversation — what a record's `meta` holds. */
  readonly meta: CreatedSession
  /** Every message the window was sent for this conversation, in order. */
  readonly messages: RuntimeEventMessage[]
  /** The card among them. */
  readonly card: PermissionRequest
  /** The conversation's provider home, as the host handed it to the app-server. */
  readonly home: string
  /** The host's answer to the press, where one was made. */
  readonly ack: ProviderAnswerAck | null
}

export const captured: Record<
  | 'asks'
  | 'asksNoAlways'
  | 'keepRefused'
  | 'pressedOnce'
  | 'alwaysOnly'
  | 'noAmendment'
  | 'acceptOrKeep'
  | 'acceptOrKeepApproved'
  | 'serverAllowed',
  Captured
> = {} as never

/**
 * ⚑ **Every Codex card below, as main's host SENT it** — one conversation per frame, each on its
 * own scripted app-server, run once and torn down before any test reads it.
 */
export async function captureTheCards(): Promise<void> {
  const userData = mkdtempSync(join(tmpdir(), 'brobot2-739-always-'))
  const root = mkdtempSync(join(tmpdir(), 'brobot2-739-always-root-'))
  const window = new Window('webContents:1')
  const { host, db, servers } = aHostOverScriptedCodex(userData, { interruptWaitMs: 40 })
  const cardsOf = (sessionId: string): PermissionRequest[] =>
    window.messages
      .filter((message) => message.sessionId === sessionId)
      .map((message) => message.event)
      .filter((event): event is PermissionRequest => event.type === 'permission_request')

  const capture = async (
    raise: (server: ScriptedAppServer) => void,
    press?: PermissionOutcome,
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
    // ⚑ The host's own answer — `taken`, or its refusal — returned before anything is waited on.
    const ack =
      press === undefined
        ? null
        : await host.respondPermission(meta.sessionId, card.id, { outcome: press }, window)
    return {
      meta,
      messages: window.messages.filter((message) => message.sessionId === meta.sessionId),
      card,
      home: server.home,
      ack,
    }
  }

  const codexAsking =
    (persist: readonly string[]) =>
    (server: ScriptedAppServer): void => {
      server.announce('item/started', THE_CALL)
      server.raise(60, 'mcpServer/elicitation/request', codexAsks(persist))
    }
  const aCommand =
    (availableDecisions: unknown[]) =>
    (server: ScriptedAppServer): void => {
      server.raise(70, 'item/commandExecution/requestApproval', {
        itemId: 'item_cmd',
        command: PREFIX.join(' '),
        cwd: root,
        proposedExecpolicyAmendment: PREFIX,
        availableDecisions,
      })
    }

  try {
    captured.asks = await capture(codexAsking(['session', 'always']))
    captured.asksNoAlways = await capture(codexAsking(['session']))
    captured.keepRefused = await capture(codexAsking(['session', 'always']), 'allow_always')
    captured.pressedOnce = await capture(codexAsking(['session', 'always']), 'allow')
    captured.alwaysOnly = await capture(aCommand([THE_AMENDMENT, 'cancel']))
    captured.noAmendment = await capture(aCommand(['accept', 'cancel']))
    // ⚑ `739` round 2 (#2) — the same command offered a plain accept AND its prefix rule, and that
    // card answered *Approve* through the host.
    captured.acceptOrKeep = await capture(aCommand(['accept', THE_AMENDMENT, 'cancel']))
    captured.acceptOrKeepApproved = await capture(
      aCommand(['accept', THE_AMENDMENT, 'cancel']),
      'allow',
    )
    captured.serverAllowed = await capture(
      (server) => server.raise(52, 'mcpServer/elicitation/request', A_ZERO_FIELD_FORM),
      'allow',
    )
  } finally {
    await host.closeAll()
    db.close()
    for (const dir of [userData, root]) rmSync(dir, { recursive: true, force: true })
  }
}

/** ⚑ Where the card's *Always allow* is kept — the file the wire names, never typed. */
export const keptFileOf = (one: Captured): string => {
  const file = one.card.scope.grants?.alwaysFile
  if (file === undefined) throw new Error('the host named no file for this card')
  return file
}

/* ------------------------------------------------------------------ the Claude cards (built) */

type Grants = NonNullable<PermissionRequest['scope']['grants']>

/**
 * ⚠️ **COMPOSED, not measured — `736`'s `rm` shape, which `740` made unreachable.** `736` measured
 * the SDK's suggestions for `rm -f zz736.txt` (the command, its folder, *accept edits*) and offered
 * *Always allow* on it; since `740` (R99, `736` F-9) an `rm` is offered its folder alone and no
 * *always* (`what-a-grant-covers.render.test.ts`' `RM_MEASURED`), and a Claude rule is kept in the
 * project's local settings, not the provider home's `settings.json` below. ⚑ Kept for its POINT —
 * the one fact no measured card carries: an *Always allow* whose press ALSO installs, for this
 * conversation, more than the rule it keeps (the wire's contract, `permissionGrantsSchema
 * .allow_always`) — and because its folder IS the conversation's (`/tmp/x`): 🔴 **`739` round 2
 * (#17)** — a folder rule for the conversation's own folder adds nothing, and beside a kept rule that
 * covers the request `740`'s *"so the same request is still asked"* would be false, so `keptGrantOf`
 * leaves it out of what the press also covers ({@link RM_ALSO}); one fact over, ANOTHER folder is said.
 */
export const RM_GRANTS: Grants = {
  allow_for_session: [
    { kind: 'tool', tool: 'Bash', content: 'rm -f zz736.txt' },
    { kind: 'directory', path: '/tmp/x' },
    { kind: 'mode', mode: 'acceptEdits' },
  ],
  allow_all_for_session: [{ kind: 'tool', tool: 'Bash' }],
  allow_always: [{ kind: 'tool', tool: 'Bash', content: 'rm -f zz736.txt' }],
  alwaysFile: '/tmp/x/home/settings.json',
}

export const RM_OFFER: PermissionOutcome[] = [
  'allow',
  'allow_for_session',
  'allow_all_for_session',
  'allow_always',
  'deny',
  'cancel',
]

/**
 * ⚑ **`740`'s MEASURED card** (R99, `736` F-4; on `main` since 5f406f2f): the CLI's *"Yes, and don't
 * ask again for: make build \*"* — the rule held for this conversation AND kept in the PROJECT's
 * `.claude/settings.local.json` — as the REAL `ClaudeRuntime` publishes it for `make build` in
 * `/tmp/x` (`claude-runtime.test.ts`' *"740 · R99 (`736` F-4) — `make build`’s rule is offered as
 * *always*, KEPT IN THE PROJECT…"*: the offer, `persistence: always` and these grants, verbatim).
 * ⚑ It offers the wholesale grant too — the card §7 reads.
 */
export const FILE_740 = '/tmp/x/.claude/settings.local.json'
const MAKE_BUILD = { kind: 'tool', tool: 'Bash', content: 'make build *' } as const
/** That rule as a person reads it: the command with any further arguments, and the rule itself. */
export const MAKE_BUILD_SAID = 'commands starting with make build (Bash(make build *))'
export const MAKE_BUILD_GRANTS: Grants = {
  allow_for_session: [MAKE_BUILD],
  allow_all_for_session: [{ kind: 'tool', tool: 'Bash' }],
  allow_always: [MAKE_BUILD],
  alwaysFile: FILE_740,
}
export const MAKE_BUILD_OFFER: PermissionOutcome[] = [
  'allow',
  'allow_for_session',
  'allow_all_for_session',
  'allow_always',
  'deny',
  'cancel',
]

export function claudeCard(
  detail: string,
  availableDecisions: PermissionOutcome[],
  grants?: Grants,
): PermissionRequest {
  return {
    type: 'permission_request',
    id: 'req_1',
    kind: 'command',
    action: 'Bash',
    detail,
    scope: {
      cwd: '/tmp/x',
      paths: [],
      networkHosts: [],
      persistence: 'always',
      ...(grants === undefined ? {} : { grants }),
      amendments: [],
      availableDecisions,
      underDisclosed: true,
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

/** ⚑ The card the conversation holds for its one request. */
export function cardItem(one: Captured): PermissionItem {
  const item = recordOf(one).transcript.items.find((each) => each.kind === 'permission')
  if (item?.kind !== 'permission') throw new Error('the fold made no permission card')
  return item
}

/** ⚑ A card one fact over — sent through main's wire and the fold. */
export function wiredItem(
  provider: 'codex' | 'claude',
  event: PermissionRequest,
  ...more: TranscriptEvent[]
): PermissionItem {
  const state = createTranscript()
  applyEvent(state, toWireEvent(provider, event) satisfies TranscriptEvent, AT)
  for (const next of more) applyEvent(state, next, AT)
  const item = state.items.find((one) => one.kind === 'permission')
  if (item?.kind !== 'permission') throw new Error('the fold made no permission card')
  return item
}

/** ⚑ The captured card without one field — the world before `723`. */
export function without(card: PermissionRequest, key: 'mcpToolCall'): PermissionRequest {
  const copy: Record<string, unknown> = { ...card }
  delete copy[key]
  return copy as PermissionRequest
}

/**
 * ⚑ **The captured MCP card, its tool a name the adapter could not clean** — `''` in the call, in the
 * action and in the rule each standing button installs, as `aToolApprovalCard` builds all three from
 * one `wordsForACard(approval.tool) ?? ''` (the 730 suite's own case, `when-codex-asks-to-run-an-mcp-
 * tool.render.test.ts`, carried to the rule). The server and the file are the host's, unchanged.
 */
export function withNoToolName(sent: PermissionRequest): PermissionRequest {
  const rule = { kind: 'tool', tool: '', server: SERVER } as const
  return {
    ...sent,
    action: '',
    mcpToolCall: { ...sent.mcpToolCall!, tool: '' },
    scope: {
      ...sent.scope,
      grants: { ...sent.scope.grants, allow_all_for_session: [rule], allow_always: [rule] },
    },
  }
}

/** ⚑ The row Home draws for the conversation, off the real projection. */
export function homeRow(record: SessionRecord): AttentionRequest {
  const rows = attentionQueue([record], () => 'waiting: permission')
  expect(rows, 'the projection produced no row').toHaveLength(1)
  return rows[0]!
}

export const render = (component: unknown, props: Record<string, unknown>): Promise<string> =>
  renderToString(createSSRApp({ render: () => h(component as never, props) }))

export const card = (item: PermissionItem, over: Record<string, unknown> = {}): Promise<string> =>
  render(PermissionCard, { item, provider: 'codex', ...over })

export const renderHome = (row: AttentionRequest): Promise<string> =>
  render(AttentionQueue, { requests: [row], now: AT + 60_000 })

/** ⚑ What a person reads — the templates carry their reasoning inline, as comments. */
const shown = (markup: string): string => markup.replace(/<!--[\s\S]*?-->/g, '')

const decode = (text: string): string =>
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

/** ⚑ How many elements carry this `data-cy`. */
export const count = (markup: string, cy: string): number =>
  shown(markup).split(`data-cy="${cy}"`).length - 1

/** ⚑ The word on a card's button for one outcome — its `<strong>` — or `undefined` when there is none. */
export function wordOn(markup: string, outcome: PermissionOutcome): string | undefined {
  const button = new RegExp(`data-cy="permission-${outcome}"[^>]*>([\\s\\S]*?)</button>`).exec(
    shown(markup),
  )?.[1]
  const strong =
    button === undefined ? undefined : /<strong[^>]*>([\s\S]*?)<\/strong>/.exec(button)?.[1]
  return strong === undefined ? undefined : decode(strong.trim())
}

/** ⚑ The outcomes a card draws a button for, in document order. */
export const buttonsOf = (markup: string): string[] =>
  [
    ...shown(markup).matchAll(
      /data-cy="permission-(allow|allow_for_session|allow_all_for_session|allow_always|deny|cancel)"/g,
    ),
  ].map((one) => one[1]!)

/**
 * ⚑ **The classes on a card's button for one outcome** — off its opening tag — or `[]` where there is
 * no such button (so an absent button fails an assertion, never a `TypeError`).
 */
export function classesOf(markup: string, outcome: PermissionOutcome): string[] {
  const tag = new RegExp(`<button[^>]*data-cy="permission-${outcome}"[^>]*>`).exec(shown(markup))
  const classes = tag === null ? undefined : /class="([^"]*)"/.exec(tag[0])?.[1]
  return classes === undefined ? [] : classes.split(/\s+/).filter((one) => one !== '')
}

/** ⚑ The words on the card's buttons that say *always* — the row and the wholesale grant alike. */
export const alwaysWordsOn = (markup: string): string[] =>
  buttonsOf(markup)
    .map((outcome) => wordOn(markup, outcome as PermissionOutcome) ?? '')
    .filter((word) => /always/i.test(word))

/** ⚑ The card, EXPANDED — a settled card folds its body away until a person opens it (034). */
export const expanded = { draft: { answers: new Map(), sent: false, answered: false, open: true } }

/** ⚑ A decision exactly as a surface builds one for an outcome it adds nothing to. */
export const plain = (
  outcome: PermissionOutcome,
): Extract<AttentionDecision, { kind: 'permission' }> => ({
  kind: 'permission',
  label: outcome,
  decision: permissionDecisionFor(outcome),
})

/** ⚑ The Home row's decision for one outcome, or `undefined` where the row offers none. */
export const decisionFor = (
  row: AttentionRequest,
  outcome: PermissionOutcome,
): Extract<AttentionDecision, { kind: 'permission' }> | undefined =>
  row.decisions.find(
    (one): one is Extract<AttentionDecision, { kind: 'permission' }> =>
      one.kind === 'permission' && one.decision.outcome === outcome,
  )

/* ------------------------------------------------------------------ the words, verbatim ONCE */

/**
 * ⚑ **The line under *Always allow*, verbatim once** — the one action, that the provider's own rule
 * is kept beyond this conversation, then THE RULE and then the FILE the wire names. ⚑ Each subject
 * also composes it by the function every surface reads (`whatThisAnswerDoes` handed `keeps`, rule 5).
 * 🔴 **739 review · re-aimed — rule first**: it said *"…, in <file> — <rule>"*; the file's path is
 * long, and what is kept is what a person weighs, so the rule now leads (*"…: <rule>, in <file>"*).
 */
export const THE_KEPT_LINE =
  'the agent may do this, and the provider’s own rule for it is kept beyond this conversation'
export const keptLine = (rule: string, file: string): string =>
  `${THE_KEPT_LINE}: ${rule}, in ${file}`
export const mcpLine = (file: string): string => keptLine(`every ${TOOL} call on ${SERVER}`, file)
/** ⚑ The `kept grant` row and Home's scope line, verbatim once. */
export const mcpKept = (file: string): string =>
  `beyond this conversation, its grant keeps: every ${TOOL} call on ${SERVER} — in ${file}`
/**
 * ⚑ What the (composed) Claude `rm` card's *Always allow* also installs for this conversation.
 * 🔴 **739 review · re-aimed**: *accept edits* says what was measured, the edits in the folders it
 * works in (`736`'s loopback). 🔴 **Round 2 (#17) · re-aimed again**: its folder IS the conversation's
 * (`/tmp/x`), and round 1 said it as *"working in /tmp/x — the folder it already works in, so the same
 * request is still asked"* — false after this press, which keeps (and installs for this conversation)
 * the rule that covers the request. ⚑ A folder that adds nothing is left out, so only the edits are.
 */
export const RM_ALSO = 'every file edit in the folders it works in, without asking (accept edits)'
/** ⚑ One fact over — the same card, its folder ANOTHER one: that folder IS what the press adds. */
export const RM_ELSEWHERE_GRANTS: Grants = {
  ...RM_GRANTS,
  allow_for_session: RM_GRANTS.allow_for_session!.map((rule) =>
    rule.kind === 'directory' ? { kind: 'directory', path: '/tmp/y' } : rule,
  ),
}
/** The host's failed-keep sentence (740, not-kept arm); §0 verifies this verbatim renderer input. */
export const NOT_KEPT_740 =
  '“always” could not be kept, so nothing was sent — this request is still waiting'

/** ⚑ The line the card and Home compose for an *Always allow* that carries `keeps`. */
export const keptLineBy = (keeps: KeptGrant): string =>
  whatThisAnswerDoes({ ...plain('allow_always'), keeps })

// ─────────────────────────────────────────────────────────────────────────────────────────────
// §0 · the wire
// ─────────────────────────────────────────────────────────────────────────────────────────────
