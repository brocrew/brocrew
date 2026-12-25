import type { WorkAncestry } from '../../../../shared/work-ancestry'
import type { TranscriptItem } from '../transcript-message-contracts'
import type {
  ToolItem,
  WorkflowRunCard,
  SubAgentCard,
  SubAgentToolRow,
} from '../transcript-tool-contracts'
import type { TranscriptState } from '../transcript-state-contracts'
import { runningCall } from '../tool-inventory'
import { nextId, itemById } from './items'

/**
 * Found by walking down from each item, not from subAgentHomes: for a card nested in
 * another card's tool entry that index holds `card:<agentId>`, not an item to scroll to.
 */
export function cardHomes(state: TranscriptState): { card: SubAgentCard; itemId: string }[] {
  const out: { card: SubAgentCard; itemId: string }[] = []
  const walk = (cards: SubAgentCard[], itemId: string): void => {
    for (const card of cards) {
      out.push({ card, itemId })
      for (const row of card.body)
        if (row.kind === 'tool' && row.subAgents) walk(row.subAgents, itemId)
    }
  }
  for (const item of state.items) walk(cardsOf(item), item.id)
  return out
}

export function acceptWorkAncestry(state: TranscriptState, read: WorkAncestry): void {
  const changedEpoch = read.after !== undefined && read.after !== state.workAncestry.after
  if (read.after !== undefined) state.workAncestry.after = read.after
  if (read.reset === true || changedEpoch) {
    state.subAgentHomes = {}
    state.subAgentCards.clear()
    state.toolItems = {}
    state.cardTools = {}
  }
  if (read.reset === true || changedEpoch) {
    state.workAncestry.agents.clear()
    state.workAncestry.tools.clear()
    state.workAncestry.dispatches.clear()
    state.workAncestry.missing = []
    state.workAncestry.truncated = false
  }
  for (const fact of read.agents) state.workAncestry.agents.set(fact.agentId, fact)
  for (const fact of read.tools) state.workAncestry.tools.set(fact.callId, fact)
  for (const fact of read.dispatches) state.workAncestry.dispatches.set(fact.callId, fact)
  if (read.missing !== undefined) state.workAncestry.missing = read.missing
  if (read.truncated !== undefined) state.workAncestry.truncated = read.truncated
}

export function* everyToolRow(state: TranscriptState): Generator<ToolItem | SubAgentToolRow> {
  for (const item of state.items) if (item.kind === 'tool') yield item
  for (const card of everyCard(state)) {
    for (const row of card.body) if (row.kind === 'tool') yield row
  }
}

/**
 * A top-level row is indexed in toolItems. A child's row is found on the card of the
 * agent that workAncestry says made the call.
 */
export function toolRowFor(
  state: TranscriptState,
  callId: string,
): ToolItem | SubAgentToolRow | undefined {
  const item = itemById(state, state.toolItems[callId])
  if (item?.kind === 'tool') return item
  const card = cardOwningTool(state, callId)
  return card?.body.find(
    (row): row is SubAgentToolRow => row.kind === 'tool' && row.callId === callId,
  )
}

export function findCard(state: TranscriptState, agentId: string): SubAgentCard | undefined {
  return state.subAgentCards.get(agentId)
}

function cardsOf(item: TranscriptItem | undefined): SubAgentCard[] {
  if (item?.kind === 'tool') return item.subAgents ?? []
  if (item?.kind === 'subAgent') return [item.card]
  return []
}

/**
 * Nested cards hang off tool rows inside other cards, so this walks the tree rather
 * than state.items.
 */
export function everyCard(state: TranscriptState): SubAgentCard[] {
  const out: SubAgentCard[] = []
  findCardWhere(state, (card) => {
    out.push(card)
    return false // never satisfied, so the walk is exhaustive
  })
  return out
}

function findCardWhere(
  state: TranscriptState,
  match: (card: SubAgentCard) => boolean,
): SubAgentCard | undefined {
  const walk = (cards: SubAgentCard[]): SubAgentCard | undefined => {
    for (const card of cards) {
      if (match(card)) return card
      for (const row of card.body) {
        if (row.kind !== 'tool' || !row.subAgents) continue
        const hit = walk(row.subAgents)
        if (hit) return hit
      }
    }
    return undefined
  }
  for (const item of state.items) {
    const hit = walk(cardsOf(item))
    if (hit) return hit
  }
  return undefined
}

/** The card of the agent that workAncestry says made `callId`. It may not hold the row. */
function cardOwningTool(state: TranscriptState, callId: string): SubAgentCard | undefined {
  const agentId = state.workAncestry.tools.get(callId)?.agentId
  return agentId === undefined ? undefined : findCard(state, agentId)
}

/**
 * The card of the first agent the dispatching call started; `undefined` until both
 * the ancestry fact and the card exist.
 */
export function cardFor(
  state: TranscriptState,
  parentToolCallId: string,
): SubAgentCard | undefined {
  const agentId = state.workAncestry.dispatches.get(parentToolCallId)?.agentIds[0]
  return agentId === undefined ? undefined : findCard(state, agentId)
}

/**
 * Put a new card in its home: inside the dispatching row when it exists, inside the dispatching
 * call when that call belongs to another agent, else at top level.
 */
export function placeCard(state: TranscriptState, card: SubAgentCard): SubAgentCard {
  const parentCallId = state.workAncestry.agents.get(card.agentId)?.dispatch ?? ''
  const parent = itemById(state, state.toolItems[parentCallId])
  if (parent?.kind === 'tool') {
    parent.subAgents = [...(parent.subAgents ?? []), card]
    state.subAgentHomes[card.agentId] = parent.id
    return card
  }
  if (nestUnderCardTool(state, card, parentCallId)) return card
  const id = nextId(state, 'subAgent')
  state.items.push({ kind: 'subAgent', id, card })
  state.subAgentHomes[card.agentId] = id
  return card
}

/** Puts back a carried card and its nested cards, unless its id is already here. */
export function restoreSubAgent(state: TranscriptState, card: SubAgentCard): void {
  if (state.subAgentCards.has(card.agentId)) return
  state.subAgentCards.set(card.agentId, card)
  placeCard(state, card)
  const register = (parent: SubAgentCard): void => {
    for (const row of parent.body) {
      if (row.kind !== 'tool') continue
      state.cardTools[row.callId] = parent.agentId
      for (const child of row.subAgents ?? []) {
        const home = state.subAgentHomes[child.agentId]
        const index = state.items.findIndex((item) => item.id === home && item.kind === 'subAgent')
        if (index >= 0) state.items.splice(index, 1)
        state.subAgentCards.set(child.agentId, child)
        state.subAgentHomes[child.agentId] = `card:${parent.agentId}`
        register(child)
      }
    }
  }
  register(card)
}

/**
 * Returns true when it found a home. The home is recorded as `card:<agentId>` because
 * the holder is a tool entry, not an item; itemById finds nothing, so rehome leaves
 * the card alone.
 */
function nestUnderCardTool(
  state: TranscriptState,
  card: SubAgentCard,
  parentCallId: string,
): boolean {
  const owner = cardOwningTool(state, parentCallId)
  const entry = owner?.body.find(
    (row): row is SubAgentToolRow => row.kind === 'tool' && row.callId === parentCallId,
  )
  if (!owner || !entry) return false
  entry.subAgents = [...(entry.subAgents ?? []), card]
  state.subAgentHomes[card.agentId] = `card:${owner.agentId}`
  return true
}

/**
 * Keeps the larger value of each counter: reports come from different paths, and a
 * later one can be lower.
 */
export function mergeUsage(
  current: SubAgentCard['usage'],
  next: NonNullable<SubAgentCard['usage']>,
): SubAgentCard['usage'] {
  const keep = (a: number | undefined, b: number | undefined): number | undefined =>
    a === undefined ? b : b === undefined ? a : Math.max(a, b)
  const tokens = keep(current?.tokens, next.tokens)
  const toolCalls = keep(current?.toolCalls, next.toolCalls)
  const ms = keep(current?.ms, next.ms)
  return {
    ...(tokens !== undefined ? { tokens } : {}),
    ...(toolCalls !== undefined ? { toolCalls } : {}),
    ...(ms !== undefined ? { ms } : {}),
  }
}

/**
 * Removes the trailing run of prose rows whose whitespace-normalized text equals the
 * summary, at most once per summary (echoedAnswers). The summary survives because the
 * card has its own place for it. Called in both arrival orders.
 */
export function dropEchoedProse(state: TranscriptState, card: SubAgentCard): void {
  const answer = normalizeSpeech(card.summary)
  if (!answer) return
  // Already answered for this exact sentence. A DIFFERENT summary — a restatement that grew — is a
  // different sentence and gets its own single removal.
  if (state.echoedAnswers[card.agentId] === answer) return
  let run = ''
  for (let index = card.body.length - 1; index >= 0; index--) {
    const row = card.body[index]
    // The first thing that is not prose ends the run: the child did something after saying this, so
    // nothing at or before it is the last thing it said.
    if (row?.kind !== 'prose') return
    run = run ? `${row.text} ${run}` : row.text
    if (normalizeSpeech(run) !== answer) continue
    card.body.splice(index, card.body.length - index)
    state.echoedAnswers[card.agentId] = answer
    return
  }
}

/** Lets a summary match prose forwarded as several rows, whatever whitespace joined them. */
function normalizeSpeech(text: string | undefined): string {
  return text === undefined ? '' : text.replace(/\s+/g, ' ').trim()
}

/**
 * Moves a top-level card under its dispatching call once ancestry names that call.
 * A card already nested stays put.
 */
export function rehome(state: TranscriptState, card: SubAgentCard): void {
  const dispatch = state.workAncestry.agents.get(card.agentId)?.dispatch
  if (dispatch === undefined) return
  const current = itemById(state, state.subAgentHomes[card.agentId])
  if (current?.kind !== 'subAgent') return // already nested, in a row or in another card
  const drop = (): void => {
    const index = state.items.findIndex((item) => item.id === current.id)
    if (index >= 0) state.items.splice(index, 1)
  }
  const parent = itemById(state, state.toolItems[dispatch])
  if (parent?.kind === 'tool') {
    drop()
    parent.subAgents = [...(parent.subAgents ?? []), card]
    state.subAgentHomes[card.agentId] = parent.id
    return
  }
  // The dispatching call may be another agent's call on its card. The conversation's
  // row is checked first. A miss leaves the card where it is.
  if (nestUnderCardTool(state, card, dispatch)) drop()
}

/**
 * A child's rows can reach the conversation before its card exists. One backward walk
 * with unshift moves tool rows and prose onto the card in arrival order; items at or
 * before the ancestry epoch are skipped.
 */
export function reclaimChildRows(state: TranscriptState, card: SubAgentCard): void {
  if (!card.parentToolCallId) return
  const reclaimed: string[] = []
  for (let index = state.items.length - 1; index >= 0; index--) {
    const item = state.items[index]
    if (!item) continue
    if (
      state.workAncestry.after >= 0 &&
      (item.ordinal === undefined || item.ordinal <= state.workAncestry.after)
    )
      continue
    // Words the child said before its card existed.
    if (item.kind === 'assistant') {
      if (
        item.parentToolCallId === undefined ||
        cardFor(state, item.parentToolCallId)?.agentId !== card.agentId
      )
        continue
      state.items.splice(index, 1)
      card.body.unshift({ kind: 'prose', id: nextId(state, 'says'), text: item.text })
      continue
    }
    if (
      item.kind !== 'tool' ||
      state.toolItems[item.callId] !== item.id ||
      state.workAncestry.tools.get(item.callId)?.agentId !== card.agentId
    )
      continue
    state.items.splice(index, 1)
    delete state.toolItems[item.callId]
    state.cardTools[item.callId] = card.agentId
    // A late card reclaims the complete row, including facts acquired after tool_call.
    // In particular, losing unfinished/background would make a stopped child call look live.
    card.body.unshift({
      kind: 'tool',
      callId: item.callId,
      name: item.name,
      ...(item.displayName === undefined ? {} : { displayName: item.displayName }),
      summary: item.summary,
      ...(item.result ? { result: { summary: item.result.summary, ok: item.result.ok } } : {}),
      ...(item.unfinished === true ? { unfinished: true } : {}),
      ...(item.background ? { background: { ...item.background } } : {}),
      ...(item.subAgents ? { subAgents: item.subAgents } : {}),
    })
    for (const child of item.subAgents ?? [])
      state.subAgentHomes[child.agentId] = `card:${card.agentId}`
    card.lastTool = runningCall(state.tools.set, item.name)
    reclaimed.push(item.callId)
  }
  // The summary may already be set when the card arrives late. echoedAnswers stops this
  // from removing a second copy.
  dropEchoedProse(state, card)
  // Only the calls that just moved: one may have dispatched a card still waiting at top level.
  for (const callId of reclaimed) adoptOrphans(state, callId)
}

/**
 * Assigns the registry's own object, so the row and the drawer stay in step. If the
 * row is missing, the run stays in the registry and later frames retry.
 */
export function attachWorkflow(state: TranscriptState, run: WorkflowRunCard): void {
  if (run.toolUseId === undefined) return
  const home = itemById(state, state.toolItems[run.toolUseId])
  if (home?.kind !== 'tool') return
  home.workflow = run
}

export function adoptWorkflows(state: TranscriptState, callId: string): void {
  for (const run of Object.values(state.workflows)) {
    if (run.toolUseId === callId) attachWorkflow(state, run)
  }
}

export function adoptOrphans(state: TranscriptState, callId: string): void {
  for (const agentId of state.workAncestry.dispatches.get(callId)?.agentIds ?? []) {
    const card = findCard(state, agentId)
    if (card !== undefined) rehome(state, card)
  }
}
