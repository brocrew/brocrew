import type { ConversationCardFacts } from '../../../shared/conversation-listing-contracts'
import type { AgentState } from '../../../shared/agent-state-contracts'
import type { HeldWork } from '../../../shared/task-contracts'
import { standingOf, standingWord, type AgentFacets, type Standing } from './agent-state'
import { readsIdle } from './who-is-idle'
import type { WorkEdge } from '../../../shared/who-called-whom'
import { TASK_IS_OPEN } from '../../../shared/work-report-contracts'
import { HOW_A_PIECE_ENDED_SAID } from '../../../shared/piece-called'
import type { WorkerBindingReading } from '../../../shared/worker-reading'
import type {
  AgentIdentity,
  ResumableSessionInfo,
  UnresumableSessionInfo,
  PieceWaitingOnPurpose,
} from '../../../shared/runtime-ipc'
import { WORK_STATE_WORD } from '../../../shared/work-state-words'
import {
  agentName,
  agentNamer,
  DEFAULT_PROFILE_ID,
  foldProfileName,
} from '../../../shared/runtime-ipc'

import { theWorkThatNamesItSaid, type WorkThatNamesIt } from '../../../shared/piece-called'
import {
  mergeProviderBlock,
  type ProviderBlockFacts,
  type ProviderLimitDisplay,
} from './provider-limit-status'
import { basenameOf } from './paths'
import { waitOnSays } from './work-waits'

/**
 * # ⚑ D-017b · the window's ONE list of conversations
 *
 * Open every conversation in the same full view regardless of process status. A new message continues it, so the list need not divide the person's navigation into open and closed populations.
 *
 * ⛔ **There is no open / closed / not-open-here split any more**, and so no heading, no gesture and
 * no word per split: every row is one conversation, and pressing it opens that conversation in its
 * one full view (`RuntimeScreen.openConversation`). ⚑ What a row SAYS is the one state
 * (`shared/agent-state.ts`, D-017 · R11) — the host's word for it, the same `list_agents` states —
 * and, where it is true, that another window has it open. ⛔ Never whether a process runs (`05` rule
 * 5).
 *
 * ⚑ **This file folds the HOST's two lists** into rows; the rail puts the conversations this window
 * holds beside them, drawn from their own records.
 */

/** One conversation the host lists, as the rail and the palette draw it. */
export interface ListedConversation extends ProviderBlockFacts, ConversationCardFacts {
  readonly worker?: WorkerBindingReading
  /** The piece it holds waiting on purpose, with its status line — the host's. */
  readonly waitingOnPurpose?: PieceWaitingOnPurpose
  readonly sessionId: string
  readonly provider: string
  /** Who is in it — the agent's name, as every surface names it (`449`). */
  readonly label: string
  /**
   * ⚑ **The identity it runs as — the slug {@link label} was named from**, folded as `agentName`
   * folds it, so a list of one agent's conversations (the Team page's) keys on what the row is
   * called. ⚠️ A row with no profile recorded ran in the default one (`ResumableSessionInfo.profileId`).
   */
  readonly identity: string
  /** Where it works — its folder's name — or `null` when this app holds no path for it. */
  readonly place: string | null
  /**
   * ⚑ The one state, as the host derives it — the list's, or what main said of it after the list
   * was asked ({@link ConversationListInput.said}).
   */
  readonly state: AgentState
  /** Where the work it holds stands, when the host read it: only a running conversation is read. */
  readonly work?: HeldWork
  /**
   * 🔴 **D-016 · commit 7 · R2 — the work that names it**, the host's: what the rail row, the
   * palette and the header show where they showed its name ({@link conversationTitle});
   * {@link label} stays beside it.
   */
  readonly named: WorkThatNamesIt | null
  /**
   * ⚑ **Another window has it open** — the one fact about where it is that a person acts on: a
   * message sent from this window is refused, and the words say to switch windows.
   */
  readonly inAnotherWindow: boolean
  /** The server it runs on, by its connection's name; absent on this computer. */
  readonly server?: string
  /** When its record last moved — the list is newest first. */
  readonly updatedAt: number
}

export interface ConversationListInput {
  readonly resumable: readonly ResumableSessionInfo[]
  readonly unresumable: readonly UnresumableSessionInfo[]
  /** ⚑ **449** — the roster that names each row; `null` before it lands, and the row says less. */
  readonly identities?: readonly AgentIdentity[] | null
  /**
   * 🔴 **D-019 · what main said a conversation is doing after this list was asked** — pushed on
   * `runtime:states`, and it wins over the row's own `state`, which is as of the read.
   */
  readonly said?: ReadonlyMap<string, AgentState>
  readonly providerSaid?: ReadonlyMap<string, ProviderBlockFacts>
}

/**
 * ⚑ **Every conversation the host lists, newest activity first.**
 *
 * ⛔ **Two kinds of row stay off it, as they always stayed off the rail** (154, 214): a conversation
 * the sweep found in a person's OWN provider folder, and one restored from a bundle this machine
 * never ran — neither was started here, and both are on *All conversations*, which holds everything.
 */
export function conversationList(input: ConversationListInput): ListedConversation[] {
  // ⚑ **One read of the roster per list** (614): 2,637 rows each searching it cost 20–28 ms a read.
  const nameOf = agentNamer(input.identities ?? null)
  const rows: ListedConversation[] = []
  const add = (row: ResumableSessionInfo | UnresumableSessionInfo): void => {
    rows.push({
      ...mergeProviderBlock(row, input.providerSaid?.get(row.sessionId)),
      ...(row.worker ? { worker: row.worker } : {}),
      ...(row.waitingOnPurpose ? { waitingOnPurpose: row.waitingOnPurpose } : {}),
      sessionId: row.sessionId,
      provider: row.provider,
      label: nameOf(row.profileId),
      identity: foldProfileName(row.profileId ?? DEFAULT_PROFILE_ID),
      place: basenameOf(row.cwd) || null,
      state: input.said?.get(row.sessionId) ?? row.state,
      named: row.named,
      ...(row.startedHereCount === undefined ? {} : { startedHereCount: row.startedHereCount }),
      ...(row.namingTaskStatus === undefined ? {} : { namingTaskStatus: row.namingTaskStatus }),
      ...(row.called ? { called: row.called } : {}),
      inAnotherWindow: row.running === 'in-a-window',
      ...(row.server === undefined ? {} : { server: row.server }),
      updatedAt: row.updatedAt,
    })
  }
  for (const row of input.resumable) add(row)
  for (const row of input.unresumable) {
    if (row.foundInUserHome || row.restoredFromBundle) continue
    add(row)
  }
  return rows.sort((one, other) => other.updatedAt - one.updatedAt)
}

/**
 * ⚑ **D-016 · commit 7 · R2 — the one title a row, the palette and the header draw**: the work that
 * names the conversation (`W1 · Bakery website`, or `W1` before it is titled), or the agent's name
 * when it holds no piece. ⚑ F033 · with what is true of it beside that — `(and 2 more)`, or how it
 * ended — in the one spelling every agent sentence uses ({@link theWorkThatNamesItSaid}).
 */
export function conversationTitle(label: string, named: WorkThatNamesIt | null): string {
  return named === null ? label : theWorkThatNamesItSaid(named)
}

export interface WorkerGroup<T> {
  readonly key: string
  readonly worker: WorkerBindingReading | null
  readonly rows: T[]
}

/** Keeps proved worker pools together; unrelated conversations keep their existing order. */
export function groupWorkers<T extends { readonly worker?: WorkerBindingReading }>(
  rows: readonly T[],
  keyOf: (row: T) => string,
): WorkerGroup<T>[] {
  const groups = new Map<string, WorkerGroup<T>>()
  for (const row of rows) {
    const worker = row.worker ?? null
    const key = JSON.stringify(
      worker ? ['worker', worker.identity, worker.giver] : ['row', keyOf(row)],
    )
    const group = groups.get(key)
    if (group) group.rows.push(row)
    else groups.set(key, { key, worker, rows: [row] })
  }
  for (const group of groups.values()) {
    if (group.worker) group.rows.sort((a, b) => a.worker!.number - b.worker!.number)
  }
  return [...groups.values()]
}

export function workerLabel(
  name: string,
  worker: WorkerBindingReading | undefined,
  named?: WorkThatNamesIt | null,
): string {
  if (worker && named) return `${name} · ${named.label}`
  return worker && worker.number !== 1 ? `${name} (${worker.number})` : name
}

/**
 * The slug of the identity a worker runs as. The host names that identity by its id (`aid:…`),
 * which is no name; an identity this window has not read keeps the id.
 */
function workerSlug(
  worker: WorkerBindingReading,
  identities: readonly AgentIdentity[] | null,
): string {
  return identities?.find((one) => one.id === worker.identity)?.slug ?? worker.identity
}

/** What to call the identity a worker runs as: its name, else its slug. */
export function workerName(
  worker: WorkerBindingReading,
  identities: readonly AgentIdentity[] | null,
): string {
  return agentName(workerSlug(worker, identities), identities)
}

export function workerDescription(
  worker: WorkerBindingReading,
  identities: readonly AgentIdentity[] | null,
): string {
  const slug = workerSlug(worker, identities)
  return worker.number === 1 ? `Worker: ${slug}.` : `Worker: ${slug} (${worker.number}).`
}

/** A wait in words: what it waits on where its holder named it, else that it waits on purpose. */
function waitSaid(mark: PieceWaitingOnPurpose): string {
  if (mark.on === undefined) return WAITING_ON_PURPOSE
  return waitOnSays(mark.on, mark.agentName)
}

/** What a conversation the host reads as idle says while it holds a piece waiting on purpose. */
const WAITING_ON_PURPOSE = WORK_STATE_WORD['waiting-on-purpose']

/** A word on a conversation's row, and what its hover adds. */
interface Said {
  readonly word: string
  readonly detail?: string
}

/** A wait on purpose as a row says it: the wait, and the status line of the piece that waits. */
function onPurposeSaid(mark: PieceWaitingOnPurpose): Required<Said> {
  const word = waitSaid(mark)
  return { word, detail: `${word}: ${mark.status}` }
}

/**
 * What a list says of a conversation, in this order: a usage limit, then the wait on purpose of an
 * idle one, then its ordinary word. The left menu, the Team page and the phone take their rows'
 * words from here, and the Work tab says what the left menu says.
 */
export function saidInAList(
  one: Partial<Pick<ListedConversation, 'state' | 'waitingOnPurpose'>>,
  facets: AgentFacets,
  limit: ProviderLimitDisplay | null,
): Said & { readonly standing: Standing } {
  const standing = standingOf(facets)
  if (limit) return { standing, word: limit.short, detail: limit.detail }
  if (standing === 'idle' && one.waitingOnPurpose)
    return { standing, ...onPurposeSaid(one.waitingOnPurpose) }
  return { standing, word: standingWord(facets, one.state) }
}

/** The wait on purpose of a listed conversation; `null` when it isn't idle or has none. */
export function waitOnPurposeOf(
  listed: Pick<ListedConversation, 'state' | 'work' | 'waitingOnPurpose'> | undefined,
): Required<Said> | null {
  if (listed?.waitingOnPurpose === undefined || !readsIdle(listed)) return null
  return onPurposeSaid(listed.waitingOnPurpose)
}

/** What a holder's own page says of the piece it holds waiting on purpose. */
export interface OwnWait {
  /** The piece's label, which its Current task line carries. */
  readonly label: string
  /** The wait in words: "waiting until 02:00", "waiting on Noor", "waiting on you". */
  readonly word: string
  /** The same, with only the number of whom it waits on, for a line with little room. */
  readonly brief: string
  /** The word and the piece's status line, whole. */
  readonly detail: string
}

/**
 * What a conversation says of its own typed wait, off its row in the one list: the words a giver's
 * page uses for it. `null` when the row is not idle or holds no piece with a typed wait.
 */
export function ownWaitSaid(
  listed: Pick<ListedConversation, 'state' | 'work' | 'waitingOnPurpose'> | undefined,
): OwnWait | null {
  const said = waitOnPurposeOf(listed)
  const mark = listed?.waitingOnPurpose
  if (said === null || mark?.on === undefined) return null
  // A piece it waits on has a number; an answer to a question has only whose it is.
  const brief = 'label' in mark.on ? waitOnSays(mark.on) : said.word
  return { label: mark.label, brief, ...said }
}

/** A status line's first sentence: up to its first full stop, question or exclamation mark, or "…". */
function firstSentence(line: string): string {
  return line.trim().split(/(?<=[.!?…])\s/)[0] ?? line
}

/**
 * What a giver's header says while a piece it gave waits on purpose: whom it waits on, that they wait
 * on purpose, and the first sentence of that piece's status line, "+N" for the other holders of its
 * open work. `whole` carries the status line whole. `null` when no piece it gave waits on purpose.
 * ⚑ The status is the holder's listed row's, and only when that row names the same piece.
 */
export function aGiverWaitsOnPurposeSays(
  gave: readonly WorkEdge[],
  listed: readonly ListedConversation[] | null,
): {
  readonly says: string
  readonly whole: string
  readonly conversation: string
  readonly lead: string
  readonly status: string | null
} | null {
  const open = gave.filter((piece) => TASK_IS_OPEN[piece.state])
  const piece = open.find((one) => one.state === 'waiting-on-purpose')
  if (piece === undefined) return null
  const holder = listed?.find((row) => row.sessionId === piece.to)
  const name = holder?.label ?? piece.toIdentity ?? 'another agent'
  const others = new Set(open.map((one) => one.to))
  others.delete(piece.to)
  const mark = holder?.waitingOnPurpose?.label === piece.label ? holder.waitingOnPurpose : undefined
  const lead = `Waiting on ${name}${others.size > 0 ? ` +${String(others.size)}` : ''}, who is ${mark === undefined ? WAITING_ON_PURPOSE : waitSaid(mark)}`
  const status = mark?.status ?? null
  return {
    says: status === null ? lead : `${lead}: ${firstSentence(status)}`,
    whole: status === null ? lead : `${lead}: ${status}`,
    conversation: piece.to,
    lead,
    status: status === null ? null : firstSentence(status),
  }
}

/** A worker's naming piece, then its other open pieces as its list row names them, newest first. */
export function workerSubtitles(
  named: WorkThatNamesIt | null | undefined,
): { key: string; text: string; lead?: string }[] {
  if (!named) return []
  return [
    ...(named.title ? [{ key: named.label, text: named.title }] : []),
    ...(named.others ?? []).map((piece) => ({
      key: piece.piece,
      text: piece.title || piece.label,
      ...(piece.title ? { lead: `${piece.label} ·` } : {}),
    })),
  ]
}

export function workerState(
  word: string | undefined,
  named: WorkThatNamesIt | null | undefined,
): string | undefined {
  return word === 'idle' && named?.ended ? `${word} · ${HOW_A_PIECE_ENDED_SAID[named.ended]}` : word
}
