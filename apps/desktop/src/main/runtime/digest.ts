import type { LedgerWalk } from '../../shared/question-contracts'
import { SUPPORTED_PROVIDERS } from '@brobot2/shared'
import { providerDefinitions } from '../providers/index'
import { CHANNEL_REFUSAL_SENTENCES } from '@brobot2/runtime'
import {
  DIGEST_LINE_KINDS,
  LINE_REGISTERS,
  claimedLine,
  observedLine,
  type ClaimedLine,
  type DigestRegister,
  type DigestGap,
  type DigestGapKind,
  type DigestLine,
  type ObservedLine,
  type ObservedLineKind,
  type NativeFanOut,
} from '../../shared/digest'
import { PERMANENCE_SAID, isRailPermanence } from '../../shared/refusals'
import { nothingRecordsWho, whoDidItSays } from '../../shared/who-did-it'
import { whereItWent } from '../../shared/questions'
import { ASKED_TO_STOP } from '../../shared/how-work-stopped'
import { pieceLine } from '../../shared/piece-called'
import { ledgersSkippedOf, skipTheLedger, type DigestRow } from '../db/session-store'
import { AGENT_TOOL_SERVER } from './agent-tools'

/**
 * distil is a pure fold over the read it is handed. Observed rows fold into one counted line
 * per kind; each work_replied keeps its own claimed line with its speaker.
 * work_given.brief and question_asked.prompt are never drawn.
 */

/** Derived from LINE_REGISTERS so a new observed kind is not silently missing from the order. */
const OBSERVED_ORDER: readonly ObservedLineKind[] = DIGEST_LINE_KINDS.filter(
  (kind): kind is ObservedLineKind =>
    (LINE_REGISTERS[kind] as readonly DigestRegister[]).includes('observed'),
)

function many(count: number, one: string, more: string): string {
  return count === 1 ? `1 ${one}` : `${String(count)} ${more}`
}

/** `say` gets the raw word off the row, which may be outside this build's vocabulary. */
function eachWord(counts: Map<string, number>, say: (word: string) => string): string {
  return [...counts].map(([word, n]) => `${String(n)} · ${say(word)}`).join('; ')
}

/**
 * Empty when no row named an actor, so a window of only old rows gets the nobody sentence alone.
 */
function whoClause(counts: Map<string, number>, lead: string): string {
  return counts.size === 0 ? '' : ` ${lead}: ${eachWord(counts, whoDidItSays)}.`
}

function nobodyClause(count: number, verb: string): string {
  // The sentence comes from shared/who-did-it, which the question and permission cards also use.
  return count === 0 ? '' : ` ${nothingRecordsWho(verb, count)}.`
}

interface Grouped {
  count: number
  at: number
  /** The newest row's own detail, or null when this kind draws none. */
  detail: string | null
}

interface NamedPiece {
  readonly piece: string
  readonly label: string
  readonly title: string
}

interface Tally {
  readonly groups: Map<ObservedLineKind, Grouped>
  readonly claims: ClaimedLine[]
  /** A piece's id to its label and title, for pieces GIVEN inside this window. */
  readonly given: Map<string, NamedPiece>
  /**
   * Held message id to the piece it carried. Old message_unqueued rows have no id and must
   * not match.
   */
  readonly byMessage: Map<string, NamedPiece>
  /**
   * Pieces some line on this card speaks for (reply, taking back, close, not sent, restart).
   * The work-without-an-ending gap subtracts it. It does not mean the work is closed.
   */
  readonly spokenFor: Set<string>
  /**
   * Each piece's questions by (conversation, request id), so a reply, taking back or close
   * of the piece can end them.
   */
  readonly questionsAboutPiece: Map<string, string[]>
  /** Requests a question_asked row named, by (conversation, request id). */
  readonly questionsNamingWork: Set<string>
  /**
   * Every routed request seen in this window, travelled or not — by `(conversation, request id)`.
   * ⛔ See {@link key} for why the pair.
   */
  readonly routed: Set<string>
  /**
   * Routed to the parent or to an agent the asker named. Only these are asked "which work", so
   * a decision only a person can settle does not fire question-without-work.
   */
  readonly travelled: Set<string>
  /**
   * Routed requests this window also saw ended — by `(conversation, request id)`. ⛔ See
   * {@link key} for why the pair.
   */
  readonly ended: Set<string>
  /** Conversations a restart caught holding work — counted once each, not once per row. */
  readonly restartedIn: Set<string>
  /** Replies about a piece that was not given in this window. */
  carriedIn: number
  /** One key per native child, holding the largest reading it reported. */
  readonly childMax: Map<string, number>
  /** Every native child seen, reporting or not. */
  readonly childSeen: Set<string>
  readonly turns: {
    completed: number
    failed: number
    interrupted: number
    /** ⛔ A `state` this build does not know — counted, never indexed. See the `turn` arm. */
    unreadable: number
  }
  refusals: number
  replies: number
  /**
   * Keyed by the raw word, not RailPermanence: rows are parsed and cast, so an unknown word
   * is still counted. Map order is first-seen.
   */
  readonly permanences: Map<string, number>
  /** request_routed.because for each decision only a person can settle, in first-seen order. */
  readonly because: Map<string, number>
  /**
   * Our own tool calls by (conversation, call id): tool_call.id is minted by the provider.
   */
  readonly ourCalls: Map<string, string>
  /** Answered requests per actor word (user_decision.by.who), raw and in first-seen order. */
  readonly answerers: Map<string, number>
  /**
   * user_decision rows with no `by` (written before actors were recorded). Kept apart from
   * answerers so that absence is not reported as an unknown actor.
   */
  answeredByNobodyRecorded: number
}

function bump(tally: Tally, kind: ObservedLineKind, at: number, detail: string | null): void {
  const held = tally.groups.get(kind)
  if (held === undefined) {
    tally.groups.set(kind, { count: 1, at, detail })
    return
  }
  held.count += 1
  // ⚠️ **The NEWEST row supplies the detail**, and `>=` rather than `>` so that rows sharing a
  // millisecond resolve to the later one in read order rather than to the first one seen.
  if (at >= held.at) {
    held.at = at
    held.detail = detail
  }
}

/**
 * Joined with NUL because ids are free strings that may contain ':'. distil folds many
 * conversations, so provider-minted ids are paired with the conversation; work ids stay bare.
 */
function key(...parts: readonly string[]): string {
  return parts.join('\u0000')
}

/**
 * Map keeps first-seen order, and the read sorts rows by time, conversation, ordinal, so the
 * same rows give the same sentence.
 */
function countWord(counts: Map<string, number>, word: string): void {
  counts.set(word, (counts.get(word) ?? 0) + 1)
}

/**
 * Providers qualify tool names differently, so each provider's splitToolName is tried and its
 * server compared with AGENT_TOOL_SERVER. The bare tool name is returned.
 */
function ourTool(name: string): string | null {
  for (const provider of SUPPORTED_PROVIDERS) {
    const split = providerDefinitions[provider].transcripts.splitToolName?.(name) ?? null
    if (split !== null && split.server === AGENT_TOOL_SERVER) return split.tool
  }
  return null
}

/**
 * Providers resend a child's running total, so keep the max per child and sum across children.
 * A missing, non-finite or negative reading leaves the child counted but not reported.
 */
function reportUsage(tally: Tally, key: string, tokens: number | undefined): void {
  tally.childSeen.add(key)
  if (tokens === undefined || !Number.isFinite(tokens) || tokens < 0) return
  const held = tally.childMax.get(key)
  if (held === undefined || tokens > held) tally.childMax.set(key, tokens)
}

function fold(rows: readonly DigestRow[], name: (id: string) => string): Tally {
  const tally: Tally = {
    groups: new Map(),
    claims: [],
    given: new Map(),
    questionsAboutPiece: new Map(),
    questionsNamingWork: new Set(),
    routed: new Set(),
    travelled: new Set(),
    ended: new Set(),
    restartedIn: new Set(),
    carriedIn: 0,
    childMax: new Map(),
    childSeen: new Set(),
    turns: { completed: 0, failed: 0, interrupted: 0, unreadable: 0 },
    refusals: 0,
    replies: 0,
    permanences: new Map(),
    because: new Map(),
    ourCalls: new Map(),
    byMessage: new Map(),
    spokenFor: new Set(),
    answerers: new Map(),
    answeredByNobodyRecorded: 0,
  }
  for (const row of rows) {
    const event = row.event
    switch (event.type) {
      case 'work_given': {
        const named = { piece: event.piece, label: event.label, title: event.title }
        tally.given.set(event.piece, named)
        if (event.messageId !== undefined) tally.byMessage.set(event.messageId, named)
        bump(
          tally,
          'work-handed-out',
          row.at,
          `${pieceLine(event.label, event.title)}, to ${name(row.sessionId)}`,
        )
        break
      }
      case 'work_replied': {
        tally.replies += 1
        const named = tally.given.get(event.piece)
        if (named === undefined) tally.carriedIn += 1
        tally.spokenFor.add(event.piece)
        const said = name(row.sessionId)
        // The questions its owner asked about it end with it, as a close's do.
        for (const asked of tally.questionsAboutPiece.get(event.piece) ?? []) tally.ended.add(asked)
        const about =
          named === undefined
            ? 'work it was given before this window'
            : pieceLine(named.label, named.title)
        tally.claims.push(
          claimedLine(
            `claim:${row.sessionId}:${String(row.ordinal)}`,
            'worker-reported',
            row.at,
            `${said} reported ${about} ${event.outcome} — ${event.summary}`,
            said,
          ),
        )
        break
      }
      case 'work_taken_back': {
        const named = tally.given.get(event.piece)
        tally.spokenFor.add(event.piece)
        // Its questions end with it; no row of their own is written.
        for (const asked of tally.questionsAboutPiece.get(event.piece) ?? []) tally.ended.add(asked)
        if (event.actor === undefined ? event.by === null : event.actor.who === 'a-person') {
          bump(
            tally,
            'work-taken-back-by-a-person',
            row.at,
            named === undefined ? null : pieceLine(named.label, named.title),
          )
          break
        }
        bump(
          tally,
          'work-taken-back',
          row.at,
          named === undefined ? null : pieceLine(named.label, named.title),
        )
        break
      }
      case 'work_closed': {
        const named = tally.given.get(event.piece)
        tally.spokenFor.add(event.piece)
        for (const asked of tally.questionsAboutPiece.get(event.piece) ?? []) tally.ended.add(asked)
        bump(
          tally,
          (event.actor === undefined ? event.by === null : event.actor.who === 'a-person')
            ? 'work-closed-by-a-person'
            : 'work-closed',
          row.at,
          named === undefined ? null : pieceLine(named.label, named.title),
        )
        break
      }
      case 'message_unqueued': {
        // Only an abandoned ending of a held message that carried a piece given in this window
        // draws a line. The detail is not drawn.
        if (event.reason !== 'abandoned' || event.messageId === undefined) break
        const held = tally.byMessage.get(event.messageId)
        if (held === undefined) break
        tally.spokenFor.add(held.piece)
        bump(tally, 'work-not-sent', row.at, pieceLine(held.label, held.title))
        break
      }
      case 'request_routed': {
        tally.routed.add(key(row.sessionId, event.requestId))
        // Branch on whereItWent, not `because === undefined`: a routing with no refusal may still
        // be addressed to a person.
        const went = whereItWent(event)
        // ⚑ **A question to an agent the asker named travelled too** — to another conversation,
        // which owes the answer — so it is counted and joined exactly as the parent's.
        if (went.is === 'the-parent' || went.is === 'the-agent-the-asker-named') {
          tally.travelled.add(key(row.sessionId, event.requestId))
          bump(tally, 'question-travelled', row.at, null)
        } else if (went.is === 'the-person-the-asker-named') {
          // Not travelled, so the which-work gap is not asked of it.
          bump(tally, 'question-addressed-to-a-person', row.at, null)
        } else {
          countWord(tally.because, went.because)
          bump(tally, 'decision-raised', row.at, null)
        }
        break
      }
      case 'question_asked': {
        // The question itself is counted on its request_routed row.
        const asked = key(row.sessionId, event.requestId)
        tally.questionsNamingWork.add(asked)
        // piece is absent for a question about no piece and on older passed-up rows.
        if (event.piece !== undefined) {
          tally.questionsAboutPiece.set(event.piece, [
            ...(tally.questionsAboutPiece.get(event.piece) ?? []),
            asked,
          ])
          bump(tally, 'question-about-work', row.at, event.label ?? null)
        }
        break
      }
      case 'request_escalated':
        bump(tally, 'question-escalated', row.at, null)
        break
      case 'request_stranded':
        bump(tally, 'question-lost', row.at, null)
        tally.ended.add(key(row.sessionId, event.requestId))
        break
      case 'request_resolved':
        // request_resolved spells it `id`. It draws no line and only ends the request.
        tally.ended.add(key(row.sessionId, event.id))
        break
      case 'request_interrupted':
        tally.ended.add(key(row.sessionId, event.requestId))
        break
      case 'user_decision':
        // Old rows have no `by`; they are counted apart and nothing is guessed for them.
        if (event.by === undefined) tally.answeredByNobodyRecorded += 1
        else countWord(tally.answerers, event.by.who)
        bump(tally, 'request-answered', row.at, null)
        tally.ended.add(key(row.sessionId, event.requestId))
        break
      case 'work_interrupted':
        bump(tally, 'work-interrupted', row.at, null)
        break
      case 'work_restarted':
        // A set: one conversation can have several restart rows in a window.
        tally.restartedIn.add(row.sessionId)
        // ⚑ **The row names the pieces the restart stalled** — the line below says that work is
        // stalled, so this card speaks for each of them.
        for (const piece of event.pieces ?? []) tally.spokenFor.add(piece)
        bump(tally, 'work-restarted', row.at, null)
        break
      case 'tool_refused':
        tally.refusals += 1
        countWord(tally.permanences, event.permanence)
        bump(tally, 'tool-refused', row.at, `${event.tool}, by the rail ${event.rail}`)
        break
      case 'turn': {
        // turn.state is read back through a cast, so an unknown state is counted as unreadable and
        // the breakdown still sums.
        if (
          event.state === 'completed' ||
          event.state === 'failed' ||
          event.state === 'interrupted'
        ) {
          tally.turns[event.state] += 1
        } else {
          tally.turns.unreadable += 1
        }
        bump(tally, 'turn-ended', row.at, null)
        break
      }
      case 'sub_agent':
        reportUsage(tally, key(row.sessionId, event.agentId), event.usage?.tokens)
        break
      case 'workflow_run': {
        // Count the roster agents only: the run's usage describes the same spend.
        for (const agent of event.agents ?? []) {
          reportUsage(tally, key(row.sessionId, event.taskId, agent.agentId), agent.tokens)
        }
        break
      }
      case 'tool_call': {
        // tool_result carries no tool name, so our calls are remembered and the result names the
        // tool.
        const ours = ourTool(event.name)
        if (ours !== null) tally.ourCalls.set(key(row.sessionId, event.id), ours)
        break
      }
      case 'tool_result': {
        // A result whose call is not ours, or fell before the window, draws nothing.
        const called = tally.ourCalls.get(key(row.sessionId, event.id))
        if (called === undefined) break
        bump(
          tally,
          'tool-answered',
          row.at,
          `${called} ${event.ok ? 'answered' : 'failed'}: ${event.summary}`,
        )
        break
      }
      default:
        break
    }
  }
  return tally
}

function sentence(kind: ObservedLineKind, group: Grouped, tally: Tally): string {
  const turns = tally.turns
  switch (kind) {
    case 'work-handed-out':
      return `${many(group.count, 'piece of work was', 'pieces of work were')} handed out — the most recent is ${group.detail ?? 'unnamed'}.`
    case 'work-taken-back':
      return `${many(group.count, 'piece of work was', 'pieces of work were')} taken back by whoever gave it — the most recent is ${group.detail ?? 'work handed out before this window'}.`
    case 'work-taken-back-by-a-person':
      return `${many(group.count, 'piece of work was', 'pieces of work were')} taken back by a person — the most recent is ${group.detail ?? 'work handed out before this window'}.`
    case 'work-closed':
      return `${many(group.count, 'piece of work was', 'pieces of work were')} closed by whoever gave it — the most recent is ${group.detail ?? 'work handed out before this window'}.`
    case 'work-closed-by-a-person':
      return `${many(group.count, 'piece of work was', 'pieces of work were')} closed by a person — the most recent is ${group.detail ?? 'work handed out before this window'}.`
    // Says only that the app did not send it: the message may still have reached the agent.
    case 'work-not-sent':
      return `${many(group.count, 'held message carrying work was not sent', 'held messages carrying work were not sent')} — the most recent carried ${group.detail ?? 'unnamed'}.`
    case 'question-travelled':
      return `${many(group.count, 'question', 'questions')} travelled to a parent.`
    // Says who it was addressed to, not that a person read it.
    case 'question-addressed-to-a-person':
      return `${many(group.count, 'question was', 'questions were')} addressed to a person by the conversation that asked.`
    case 'decision-raised':
      return `${many(group.count, 'request', 'requests')} came up that only a person can settle: ${eachWord(
        tally.because,
        (word) =>
          // Same fallback as PersonsQuestions.decisionsForAPerson for a reason this build does not
          // know.
          CHANNEL_REFUSAL_SENTENCES[word as keyof typeof CHANNEL_REFUSAL_SENTENCES] ??
          'something only a person can settle, of a kind this app has not been taught',
      )}.`
    case 'question-escalated':
      return `${many(group.count, 'question', 'questions')} ran past a deadline and reached a person.`
    case 'question-lost':
      return `${many(group.count, 'question was', 'questions were')} still open when the app last went away.`
    case 'request-answered':
      // An agent can answer too, so no "by a person". Named actors and rows with no actor get
      // separate clauses.
      return `${many(group.count, 'request was', 'requests were')} answered.${whoClause(
        tally.answerers,
        'Who answered',
      )}${nobodyClause(tally.answeredByNobodyRecorded, 'answered')}`
    case 'work-interrupted':
      // Counts the ask: a turn may still complete after it.
      return `Work was ${ASKED_TO_STOP} ${many(group.count, 'time', 'times')}.`
    case 'work-restarted':
      // A restart stalls the work; it does not recover it.
      return `The app restarted while ${many(tally.restartedIn.size, 'conversation', 'conversations')} still held work nobody had finished; that work is stalled until somebody drives it.`
    case 'tool-refused':
      return `${many(group.count, 'tool call was', 'tool calls were')} refused — the most recent was ${group.detail ?? 'unnamed'}. How long each is expected to hold: ${eachWord(
        tally.permanences,
        (word) => (isRailPermanence(word) ? PERMANENCE_SAID[word] : word),
      )}.`
    case 'turn-ended': {
      const parts = [
        turns.completed === 0 ? null : `${String(turns.completed)} completed`,
        turns.failed === 0 ? null : `${String(turns.failed)} failed`,
        turns.interrupted === 0 ? null : `${String(turns.interrupted)} interrupted`,
        // ⚑ **Named rather than dropped**, so the breakdown always sums to the count above it.
        turns.unreadable === 0 ? null : `${String(turns.unreadable)} this app could not read`,
      ].filter((part): part is string => part !== null)
      return `${many(group.count, 'turn', 'turns')} ended — ${parts.join(', ')}.`
    }
    case 'question-about-work':
      return `${many(group.count, 'question says', 'questions say')} which piece of work it is about — the most recent is ${group.detail ?? 'work handed out before this window'}.`
    case 'tool-answered':
      return `${many(group.count, 'call to this app’s own tools', 'calls to this app’s own tools')} came back — the most recent was ${group.detail ?? 'unnamed'}.`
  }
  // No worker-reported arm: kind is ObservedLineKind, so the switch is exhaustive.
}

const GAP_WORDS: Readonly<Record<DigestGapKind, (count: number) => string>> = {
  'unverified-outcome': (count) =>
    `${many(count, 'outcome is', 'outcomes are')} what a worker reported. Nothing in this app checked one.`,
  'carried-in': (count) =>
    `${many(count, 'report is', 'reports are')} about work handed out before this window, so the digest can name the outcome but not the piece of work.`,
  'native-usage-incomplete': (count) =>
    `${many(count, 'native child', 'native children')} reported no usage INSIDE this window. ⚠️ That is not zero, and it is not *never* either: a report the same child made before the window is not in this number.`,
  'collision-target': (count) =>
    `${many(count, 'refusal names', 'refusals name')} the rail and not what it collided with — the target is not recorded anywhere.`,
  'question-without-work': (count) =>
    `${many(count, 'question does', 'questions do')} not say which piece of work it is about.`,
  'source-unreadable': (count) =>
    `${many(count, 'row', 'rows')} of the record this digest reads could not be read, so part of what happened here is missing from every line above. ⚠️ Nothing records why, and a row this app dropped is a row nothing else here can stand in for.`,
  'source-skipped': (count) =>
    `${many(count, 'conversation’s record', 'conversations’ records')} could not be read, so part of what happened here is missing from every line above. ⚠️ Nothing records why.`,
  'open-is-not-waiting': (count) =>
    `${many(count, 'request was', 'requests were')} raised here and nothing this digest reads ended one. ⚠️ It does not read a conversation stopping, so *open* means no ending in its vocabulary — never that somebody is still waiting.`,
  'work-without-an-ending': (count) =>
    `${many(count, 'piece of work was', 'pieces of work were')} handed out here and nothing this digest reads says what became of one. ⚠️ A turn ending, a stop and a conversation replaced because it could not be reopened are what leave work undriven, and none of those rows names a piece of work — so this card can count them and never tell you whose work stopped.`,
}

function gap(kind: DigestGapKind, count: number): DigestGap | null {
  if (count <= 0) return null
  return { kind, says: GAP_WORDS[kind](count), count }
}

/**
 * Takes the whole walk so unread rows and skipped conversations reach the gaps; rows alone
 * could not tell an empty window from an unreadable one.
 */
export function distil(
  read: LedgerWalk<DigestRow>,
  name: (id: string) => string,
): { lines: readonly DigestLine[]; gaps: readonly DigestGap[]; fanOut: NativeFanOut } {
  const tally = fold(read.rows, name)

  const observed = OBSERVED_ORDER.flatMap((kind): ObservedLine[] => {
    const group = tally.groups.get(kind)
    if (group === undefined) return []
    return [
      observedLine(`observed:${kind}`, kind, group.count, group.at, sentence(kind, group, tally)),
    ]
  })
  // Observations first, then claims newest first.
  const claims = [...tally.claims].sort((left, right) => right.at - left.at)

  const reported = tally.childMax.size
  const fanOut: NativeFanOut = {
    children: tally.childSeen.size,
    reported,
    missing: tally.childSeen.size - reported,
    // ⛔ **`null`, never `0`, when nothing reported.** Zero is a claim about spend.
    tokens: reported === 0 ? null : [...tally.childMax.values()].reduce((sum, one) => sum + one, 0),
  }

  const unanswered = [...tally.routed].filter((id) => !tally.ended.has(id)).length
  const withoutWork = [...tally.travelled].filter((id) => !tally.questionsNamingWork.has(id)).length
  const workWithoutAnEnding = [...tally.given.keys()].filter(
    (piece) => !tally.spokenFor.has(piece),
  ).length

  const gaps = [
    gap('unverified-outcome', tally.replies),
    gap('carried-in', tally.carriedIn),
    gap('native-usage-incomplete', fanOut.missing),
    gap('collision-target', tally.refusals),
    gap('question-without-work', withoutWork),
    gap('open-is-not-waiting', unanswered),
    gap('work-without-an-ending', workWithoutAnEnding),
    gap('source-unreadable', read.rowsUnread),
    gap('source-skipped', read.ledgersSkipped ?? 0),
  ].filter((one): one is DigestGap => one !== null)

  return { lines: [...observed, ...claims], gaps, fanOut }
}

/** If distil throws, fold each conversation alone and skip (warn and count) the ones that throw. */
export function distilSkipping(
  read: LedgerWalk<DigestRow>,
  name: (id: string) => string,
): { readonly read: LedgerWalk<DigestRow>; readonly distilled: ReturnType<typeof distil> } {
  try {
    return { read, distilled: distil(read, name) }
  } catch {
    const skipped = new Set<string>()
    for (const sessionId of new Set(read.rows.map((row) => row.sessionId))) {
      const own = { ...read, rows: read.rows.filter((row) => row.sessionId === sessionId) }
      try {
        distil(own, name)
      } catch (error) {
        skipTheLedger(sessionId, error, undefined)
        skipped.add(sessionId)
      }
    }
    const kept: LedgerWalk<DigestRow> = {
      ...read,
      rows: read.rows.filter((row) => !skipped.has(row.sessionId)),
      ...ledgersSkippedOf((read.ledgersSkipped ?? 0) + skipped.size),
    }
    try {
      return { read: kept, distilled: distil(kept, name) }
    } catch (error) {
      // Still throws with every single culprit removed, so skip and count every conversation.
      const every = new Set(read.rows.map((row) => row.sessionId))
      for (const sessionId of every) {
        if (!skipped.has(sessionId)) skipTheLedger(sessionId, error, undefined)
      }
      const none: LedgerWalk<DigestRow> = {
        ...read,
        rows: [],
        ...ledgersSkippedOf((read.ledgersSkipped ?? 0) + every.size),
      }
      return { read: none, distilled: distil(none, name) }
    }
  }
}
