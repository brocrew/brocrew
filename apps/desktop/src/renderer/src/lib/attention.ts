import type {
  CardNobodyHolds,
  PendingCard,
  PersonsDecision,
} from '../../../shared/question-contracts'
import type {
  CreatedSession,
  PermissionDecision,
  Provider,
  UserInputResponse,
} from '../../../shared/runtime-ipc'

import {
  ALLOW,
  I_OPENED_IT,
  ALLOW_FOR_THIS_CONVERSATION,
  ALLOW_ONCE,
  inTheAgentsWords,
  noWayToAllow,
  permissionDecisionFor,
  permissionOffer,
  whatTheMarksSay,
  wideGrantWarning,
  conversationGrantSaid,
  conversationGrantCovers,
  keptGrantOf,
  keptGrantSaid,
  ALWAYS_ALLOW,
  type PermissionOffer,
} from './permission-offer'
import { NEEDING_WORD } from './agent-state'
import { whereItWorks, type SessionRecord } from './session-record'
import {
  applyEvent,
  createTranscript,
  isAwaitingAnswer,
  markAnswerRefused,
  type PermissionRequestEvent,
  type PermissionOutcome,
  type TranscriptItem,
  type TranscriptState,
} from './transcript'
import {
  serversAskOf,
  userInputOffer,
  type AttentionDecision,
  type AttentionLimit,
} from './user-input-offer'

function markFields(
  said: ReturnType<typeof whatTheMarksSay>,
  offer: PermissionOffer,
): { marksSay?: readonly string[]; refusesFirst?: true } {
  const lines = [said.grantWithheld, said.defaultIsNo, said.providerReason].filter(
    (one): one is string => one !== null,
  )
  return {
    ...(lines.length > 0 ? { marksSay: lines } : {}),
    ...(offer.primary === 'refuses' ? { refusesFirst: true as const } : {}),
  }
}

export type { AttentionDecision, AttentionLimit }

/** A direct jump could not find a question card to show. */
export const OPEN_REQUEST_MISSED = 'Couldn’t reach that question.'

export interface AttentionRequest {
  card?: Extract<TranscriptItem, { kind: 'permission' | 'userInput' }>
  /** Distinct across conversations — the list renders on this. */
  key: string
  sessionId: string
  /** The PROVIDER's request id, which is what `respondPermission` / `respondUserInput` take. */
  requestId: string
  /** The transcript item, so opening the conversation can scroll to the card itself. */
  itemId: string
  kind: 'permission' | 'question'
  /** The conversation's folder name, or its id when it has no folder. */
  where: string
  /**
   * Whether a caller other than this window can drive the conversation; shown on
   * the row so Waiting on you has it without opening the conversation.
   */
  hasACommander: boolean
  /**
   * This app routed the request: its parent answers it, or the person's queue lists it from the
   * host's read. Absent when nothing routed it. See listedNowhereElse.
   */
  routed?: true
  provider: Provider | null
  /** The profile whose home it runs in, when the host has said. */
  profileId: string | null
  /**
   * profileId named through attentionQueue's nameOf; null when the host has not said.
   * profileId keeps the host's slug.
   */
  who: string | null
  standing: string
  /** The heading: a permission's summary, else its action; a question's prompt. */
  asked: string
  scope: string[]
  /**
   * How many of the first scope lines are about this one action (actionScopeLines). Absent on a
   * question.
   */
  actionLines?: number
  /**
   * underDisclosed: the adapter could not represent the full scope.
   * detailOmitted: how many characters were cut from the detail.
   */
  underDisclosed: boolean
  detailOmitted: number | null
  /**
   * Why no Allow is offered, in the card's words (noWayToAllow); null otherwise and on questions.
   */
  noPositive: string | null
  /**
   * whatTheMarksSay's lines: the provider's marks, then its own reason. Absent when there are none.
   */
  marksSay?: readonly string[]
  /**
   * The agent's own reason for the ask (agentReason), named from who; not a scope line.
   * Absent when the request carries none.
   */
  agentSays?: string
  /** Set when the offer leads with its refusals (a default-to-no ask). */
  refusesFirst?: true
  /** When the card arrived, epoch ms; null when no time was recorded, which sorts last. */
  at: number | null
  decisions: AttentionDecision[]
  /** Why there is no one-click answer here, or null when there is one. */
  limit: AttentionLimit | null
  /** An answer from this window is in flight (the draft's sent). */
  sent: boolean
  /**
   * The host's words for why the last answer from here was refused, on a card still waiting.
   * Read off the item (TranscriptItem.refused), not the ack, so it matches the card.
   */
  refused: string | null
}

/** Keyed by PermissionDecision['outcome'], so a new outcome does not compile without a label. */
const OUTCOME_LABEL: Record<PermissionDecision['outcome'], string> = {
  allow: ALLOW,
  allow_for_session: ALLOW_FOR_THIS_CONVERSATION,
  allow_all_for_session: 'Allow all for this conversation',
  allow_always: ALWAYS_ALLOW,
  deny: 'Deny',
  cancel: 'Cancel',
}

/**
 * The payload a click sends; the session id comes off the row, not the active conversation.
 * Every arm builds a fresh value: queue decisions can be reactive Proxies, which Electron
 * cannot structured-clone.
 */
export function answerFor(
  decision: AttentionDecision,
): { permission: PermissionDecision } | { userInput: UserInputResponse } {
  if (decision.kind === 'permission')
    return { permission: permissionDecisionFor(decision.decision.outcome) }
  if (decision.kind === 'reject') return { userInput: { kind: 'reject' } }
  // Approve sends no answers: a made-up question id would reach the provider as a real key.
  if (decision.kind === 'approve') return { userInput: { kind: 'answer', answers: {} } }
  return { userInput: { kind: 'answer', answers: { [decision.questionId]: decision.option } } }
}

export function shortcutFor(
  decisions: readonly AttentionDecision[],
  response: UserInputResponse,
): AttentionDecision | undefined {
  if (response.kind === 'reject') return decisions.find((decision) => decision.kind === 'reject')
  const entries = Object.entries(response.answers)
  if (entries.length === 0) return decisions.find((decision) => decision.kind === 'approve')
  if (entries.length !== 1) return undefined
  const [id, value] = entries[0]!
  return decisions.find(
    (decision) =>
      decision.kind === 'answer' && decision.questionId === id && decision.option === value,
  )
}

export function permissionOutcomes(decisions: readonly AttentionDecision[]): PermissionOutcome[] {
  return decisions.flatMap((decision) =>
    decision.kind === 'permission' ? [decision.decision.outcome] : [],
  )
}

export function permissionShortcutFor(
  decisions: readonly AttentionDecision[],
  outcome: PermissionOutcome,
): AttentionDecision | undefined {
  return decisions.find(
    (decision) => decision.kind === 'permission' && decision.decision.outcome === outcome,
  )
}

/** Tie order by kind, as a Record so a new kind does not compile until it is ranked. */
const URGENCY_OF_KIND: Readonly<Record<AttentionRequest['kind'], number>> = {
  permission: 0,
  question: 1,
}

/** Oldest first and a row with no time last; ties go by kind, then by key, so the order is stable. */
export const oldestFirst =
  <Row extends { readonly kind: string; readonly key: string }>(
    since: (row: Row) => number | null,
    rank: Readonly<Record<Row['kind'], number>>,
  ) =>
  (a: Row, b: Row): number => {
    const [from, to] = [since(a), since(b)]
    if (from !== to) return from === null ? 1 : to === null ? -1 : from - to
    if (a.kind !== b.kind) return rank[a.kind as Row['kind']] - rank[b.kind as Row['kind']]
    return a.key < b.key ? -1 : 1
  }

const byUrgency = oldestFirst<AttentionRequest>((request) => request.at, URGENCY_OF_KIND)

/**
 * Everything waiting on the user, oldest first. Read off each record's `control` fold rather than
 * kept as a list of its own, so it cannot drift from the card.
 */
export function attentionQueue<Conversation extends ConversationWithCards>(
  records: readonly Conversation[],
  standingFor: (record: Conversation) => string,
  nameOf: (slug: string) => string = (slug) => slug,
): AttentionRequest[] {
  const queue: AttentionRequest[] = []
  for (const record of records) {
    const state = record.control
    // O(1), and the reason this scales: a quiet conversation is never walked.
    if (state.pending.permissions + state.pending.questions === 0) continue
    const standing = standingFor(record)
    const where = whereItWorks(record) ?? record.sessionId
    // One walk of items: looking each request up via requestItems would cost requests x items.
    for (const item of state.items) {
      if (item.kind !== 'permission' && item.kind !== 'userInput') continue
      if (!isAwaitingAnswer(item)) continue
      const requestId = item.request.id
      const common = {
        key: `${record.sessionId}:${requestId}`,
        sessionId: record.sessionId,
        requestId,
        itemId: item.id,
        card: item,
        where,
        provider: record.meta?.provider ?? null,
        profileId: record.meta?.profileId ?? null,
        who: record.meta?.profileId == null ? null : nameOf(record.meta.profileId),
        standing,
        at: item.at ?? null,
        // get, not requestDraft, which creates a draft when there is none; reading only .sent keeps
        // typing into the draft from invalidating this.
        sent: record.requests.get(requestId)?.sent === true,
        // Read off the item: markAnswerRefused writes it and isAwaitingAnswer ignores it, so a
        // refused answer keeps the card in this queue.
        refused: item.refused,
        hasACommander: record.meta?.hasACommander === true,
        ...(item.routed === true ? { routed: true as const } : {}),
      }
      if (item.kind === 'permission') {
        const scope = item.request.scope
        // The same call PermissionCard makes, so the row offers what the card offers.
        const offer = permissionOffer(scope.availableDecisions, item.request.action, item.request)
        const server = serversAskOf(item.request)
        // Carried on the decision for display; answerFor sends only the outcome.
        const covers = conversationGrantCovers(scope)
        const keeps = keptGrantOf(scope)
        // The wide grant is offered here too, after the row, under the card's warning.
        const call = item.request.mcpToolCall
        const wide: AttentionDecision | null =
          offer.wide === null
            ? null
            : {
                kind: 'permission',
                label: offer.wide.label,
                decision: permissionDecisionFor(offer.wide.outcome),
                warns: wideGrantWarning(item.request.action, item.request),
                ...(call === undefined
                  ? {}
                  : { mcpToolCall: { server: call.server, tool: call.tool } }),
              }
        queue.push({
          ...common,
          kind: 'permission',
          asked: item.request.summary ?? item.request.action,
          scope: permissionScopeLines(item.request.detail, scope),
          actionLines: actionScopeLines(item.request.detail, scope).length,
          underDisclosed: scope.underDisclosed,
          detailOmitted: item.request.detailOmitted ?? null,
          decisions: offer.row.map((outcome) => ({
            kind: 'permission' as const,
            label:
              outcome === 'allow' && server?.opensALink === true
                ? I_OPENED_IT
                : outcome === 'allow' && item.request.mcpToolCall !== undefined
                  ? ALLOW_ONCE
                  : OUTCOME_LABEL[outcome],
            // Only the plain outcome; edits to what runs (updatedInput, a deny message) belong on
            // the card.
            decision: permissionDecisionFor(outcome),
            // A Cancel that stops no turn; display only, since answerFor sends the outcome alone.
            ...(outcome === 'cancel' && item.request.cancelStopsNothing === true
              ? { stopsNothing: true as const }
              : {}),
            ...(server === undefined ? {} : { server }),
            ...(outcome === 'allow_for_session' && covers !== null ? { covers } : {}),
            ...(outcome === 'allow_always' && keeps !== null ? { keeps } : {}),
          })),
          limit: null,
          noPositive: noWayToAllow(scope.noPositiveBecause, offer)?.says ?? null,
          ...markFields(whatTheMarksSay(item.request, offer, common.provider), offer),
          ...(item.request.agentReason
            ? { agentSays: inTheAgentsWords(common.who, item.request.agentReason) }
            : {}),
        })
        if (wide !== null) queue.at(-1)?.decisions.push(wide)
        continue
      }
      const questions = item.request.questions
      const grant = item.request.permission
      // userInputOffer, the call QuestionCard makes, decides decisions and limit from the whole
      // request.
      const offer = userInputOffer(item.request)
      const only = questions.length === 1 ? questions[0] : undefined
      queue.push({
        ...common,
        kind: 'question',
        asked: only?.prompt ?? item.request.prompt,
        scope:
          grant !== undefined
            ? grantScopeLines(grant)
            : questionScopeLines(item.request.prompt, only?.prompt),
        underDisclosed: false,
        detailOmitted: null,
        // A question has no permission outcomes to be short of.
        noPositive: null,
        decisions: offer.decisions,
        limit: offer.limit,
        ...(grant?.agentReason
          ? { agentSays: inTheAgentsWords(common.who, grant.agentReason) }
          : {}),
      })
    }
  }
  return queue.sort(byUrgency)
}

/** What {@link attentionQueue} reads off a conversation. */
export interface ConversationWithCards {
  readonly sessionId: string
  readonly meta: Partial<
    Pick<CreatedSession, 'provider' | 'profileId' | 'cwd' | 'hasACommander'>
  > | null
  readonly control: TranscriptState
  readonly requests: ReadonlyMap<string, { readonly sent: boolean }>
}

/**
 * The row for a card in a conversation this window does not hold: attentionQueue over a
 * conversation holding only that card, so it offers what the card offers.
 */
export function attentionToACardNobodyHolds(
  sessionId: string,
  card: CardNobodyHolds & Partial<Pick<PendingCard, 'at' | 'cwd' | 'hasACommander'>>,
  press: CardPress,
  nameOf: (slug: string) => string,
): AttentionRequest | undefined {
  const control = createTranscript()
  applyEvent(control, card.asked, card.at, card.ordinal)
  const pressed = press.cardOrdinal === card.ordinal ? press : undefined
  if (pressed?.refused != null) markAnswerRefused(control, card.asked.id, pressed.refused)
  const conversation: ConversationWithCards = {
    sessionId,
    meta: {
      provider: card.provider,
      profileId: card.profileId,
      cwd: card.cwd,
      hasACommander: card.hasACommander,
    },
    control,
    requests: new Map([[card.asked.id, { sent: pressed?.sent === true }]]),
  }
  const standing =
    NEEDING_WORD[card.asked.type === 'permission_request' ? 'permission' : 'question']
  return attentionQueue([conversation], () => standing, nameOf)[0]
}

/** This window's last press on a card whose conversation it does not hold. */
export interface CardPress {
  readonly cardOrdinal?: number
  readonly sent: boolean
  readonly refused: string | null
}

/**
 * The cards for the person's queue rows in conversations this window does not hold: the one a
 * decision carries when no window holds it, else the host's pending one.
 */
export function cardsNotHeldHere(
  decisions: readonly PersonsDecision[],
  pending: readonly PendingCard[],
  held: ReadonlySet<string>,
  pressOn: (key: string) => CardPress | undefined,
  nameOf: (slug: string) => string,
): Map<string, AttentionRequest> {
  const rows = new Map<string, AttentionRequest>()
  const add = (sessionId: string, requestId: string, card: CardNobodyHolds): void => {
    const key = `${sessionId}:${requestId}`
    if (held.has(sessionId) || rows.has(key)) return
    const press = pressOn(key) ?? { sent: false, refused: null }
    const row = attentionToACardNobodyHolds(sessionId, card, press, nameOf)
    if (row !== undefined) rows.set(key, row)
  }
  for (const { request, card } of decisions) {
    if (card !== undefined) add(request.askedBy, request.requestId, card)
  }
  for (const card of pending) {
    if (card.routed === true) add(card.sessionId, card.asked.id, card)
  }
  return rows
}

/**
 * This window's own rows, and the host's cards that neither its transcripts (`held`) nor the
 * person's queue already draw: all of them in a window that holds no transcript yet.
 */
export function waitingOnYouCards<Conversation extends ConversationWithCards>(
  live: readonly Conversation[],
  standingFor: (record: Conversation) => string,
  cards: readonly PendingCard[],
  held: (sessionId: string) => Pick<ConversationWithCards, 'control'> | null | undefined,
  pressed: ReadonlyMap<string, CardPress>,
  nameOf: (slug: string) => string,
): AttentionRequest[] {
  const here = attentionQueue(live, standingFor, nameOf).map((row) => {
    const press = pressed.get(row.key)
    if (!row.card || row.refused !== null || !press?.refused) return row
    if (press.cardOrdinal !== row.card.ordinal) return row
    return { ...row, refused: press.refused, card: { ...row.card, refused: press.refused } }
  })
  const there = cards.flatMap((card) => {
    const { sessionId, asked } = card
    if (card.routed === true || held(sessionId)?.control.requestItems.has(asked.id)) return []
    const press = pressed.get(`${sessionId}:${asked.id}`) ?? { sent: false, refused: null }
    return attentionToACardNobodyHolds(sessionId, card, press, nameOf) ?? []
  })
  return there.length === 0 ? here : [...here, ...there].sort(byUrgency)
}

/** The rows a window draws, by key: what the queue's rows offer a card's own answers from. */
export const answerableByKey = (requests: readonly AttentionRequest[]) =>
  new Map(requests.map((request) => [request.key, request]))

/**
 * Rows this app did not route. A routed card is its parent's to answer or is already listed from
 * the host's read.
 */
export function listedNowhereElse(requests: readonly AttentionRequest[]): AttentionRequest[] {
  return requests.filter((request) => request.routed !== true)
}

/**
 * Every sessionId:requestId this window answered and did not get back open. Reads the draft's
 * answered, not sent: sent also clears on refusals that close the card. Walks drafts, not items,
 * because settled conversations are the ones attentionQueue skips.
 */
export function answeredFromHere(records: readonly SessionRecord[]): ReadonlySet<string> {
  const keys = new Set<string>()
  for (const record of records) {
    for (const [requestId, draft] of record.requests) {
      if (draft.answered) keys.add(`${record.sessionId}:${requestId}`)
    }
  }
  return keys
}

/**
 * What approving would authorize, as lines: the action first, then grant and proposed-rule lines.
 * Empty fields are dropped, not shown as 'none'.
 */
function permissionScopeLines(
  detail: string,
  scope: {
    cwd?: string
    paths: readonly string[]
    networkHosts: readonly string[]
    persistence: 'once' | 'session' | 'always'
    grantRoot?: string
    amendments: readonly { kind: string; detail: string }[]
    availableDecisions?: readonly string[]
    grants?: PermissionRequestEvent['scope']['grants']
  },
): string[] {
  const lines = actionScopeLines(detail, scope)
  // A standing grant gets a line and once does not. always gets it only beside a conversation
  // grant, since Always allow has its own line.
  if (
    scope.persistence === 'session' ||
    (scope.persistence === 'always' &&
      (scope.availableDecisions ?? []).some(
        (one) => one === 'allow_for_session' || one === 'allow_all_for_session',
      ))
  ) {
    lines.push('for the whole conversation, not just this action')
  }
  const covers = conversationGrantSaid(scope)
  if (covers !== null) lines.push(covers)
  const kept = keptGrantSaid(keptGrantOf(scope))
  if (kept !== null) lines.push(kept)
  // An amendment is a proposal only. When Always allow keeps a command-prefix rule, the kept line
  // above shows that rule, not the proposal.
  const keepsARule = (scope.grants?.allow_always ?? []).some(
    (rule) => rule.kind === 'command-prefix',
  )
  for (const amendment of scope.amendments) {
    if (keepsARule && amendment.kind === 'exec') {
      lines.push(
        `Only “${ALWAYS_ALLOW}” saves the rule shown above. Proposed ${amendment.kind} rule: ${amendment.detail}`,
      )
      continue
    }
    lines.push(
      `proposed for future ${amendment.kind}, not applied by any answer here: ${amendment.detail}`,
    )
  }
  return lines
}

/** The first lines of {@link permissionScopeLines}: this one action, before anything a grant adds. */
function actionScopeLines(
  detail: string,
  scope: {
    cwd?: string
    paths: readonly string[]
    networkHosts: readonly string[]
    grantRoot?: string
  },
): string[] {
  const lines: string[] = []
  if (detail !== '') lines.push(detail)
  if (scope.cwd !== undefined && scope.cwd !== '') lines.push(`in ${scope.cwd}`)
  if (scope.paths.length > 0) lines.push(`paths: ${scope.paths.join(', ')}`)
  if (scope.networkHosts.length > 0) lines.push(`network: ${scope.networkHosts.join(', ')}`)
  if (scope.grantRoot !== undefined && scope.grantRoot !== '') {
    lines.push(`grants write under ${scope.grantRoot}`)
  }
  return lines
}

/** The request's own prompt, when it is not already the heading. */
function questionScopeLines(prompt: string, heading: string | undefined): string[] {
  return heading === undefined || heading === prompt || prompt === '' ? [] : [prompt]
}

/**
 * What a grant would authorize, with a permission row's prefixes. A grant names no host, so the
 * network line says only that access is requested. Every path is listed.
 */
function grantScopeLines(grant: {
  cwd?: string
  reason?: string
  paths: readonly string[]
  network: boolean
}): string[] {
  const lines: string[] = []
  if (grant.reason !== undefined && grant.reason !== '') lines.push(grant.reason)
  if (grant.cwd !== undefined && grant.cwd !== '') lines.push(`in ${grant.cwd}`)
  if (grant.paths.length > 0) lines.push(`paths: ${grant.paths.join(', ')}`)
  if (grant.network) lines.push('network: access requested, without naming a host')
  return lines
}
