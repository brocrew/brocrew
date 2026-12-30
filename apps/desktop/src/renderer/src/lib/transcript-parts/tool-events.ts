import { mergeRun } from '../native-run'
import type { WorkflowRunCard, SubAgentToolRow } from '../transcript-tool-contracts'
import { mergeWorkflowAgents, mergeWorkflowPhases } from '../workflow'
import { drawsAsACard } from '../draws-as-a-card'
import { ownToolOf, runningCall } from '../tool-inventory'
import { undoneBy, undoneSays } from '../own-call'
import { messageCall, messageResult } from '../message-receipts'
import { nextId, itemById } from './items'
import { removeRows, tellItsRefusal } from './notices'
import { toolOutcome } from '../tool-outcome'
import { closeStreaming, detachment } from './lifecycle'
import { outgoingToolOf, settleTheGive, claimAhead, dropRowsAhead } from './messages'
import {
  findCard,
  cardFor,
  placeCard,
  mergeUsage,
  dropEchoedProse,
  rehome,
  reclaimChildRows,
  attachWorkflow,
  adoptWorkflows,
  adoptOrphans,
} from './cards'
import type { TranscriptState } from '../transcript-state-contracts'
import type { TranscriptEvent } from '../../../../shared/conversation-events'

type ToolEvent = Extract<
  TranscriptEvent,
  {
    type: 'sub_agent' | 'activity' | 'tool_call' | 'tool_result' | 'workflow_run'
  }
>

export function foldEvent(state: TranscriptState, event: ToolEvent, at?: number): void {
  switch (event.type) {
    case 'sub_agent': {
      const dispatch = state.workAncestry.agents.get(event.agentId)?.dispatch
      const existing = findCard(state, event.agentId)
      const card =
        existing ??
        placeCard(state, {
          agentId: event.agentId,
          ...(dispatch === undefined ? {} : { parentToolCallId: dispatch }),
          ...(event.idKind ? { idKind: event.idKind } : {}),
          ...(event.origin ? { origin: event.origin } : {}),
          running: true,
          body: [],
        })
      state.subAgentCards.set(event.agentId, card)
      // Phases report different fields; mergeRun keeps earlier values a later phase leaves out.
      card.run = mergeRun(card.run, event.run)
      if (event.idKind) card.idKind = event.idKind
      if (event.origin) card.origin = event.origin
      if (dispatch !== undefined) card.parentToolCallId = dispatch
      if (event.kind) card.kind = event.kind
      if (event.title) card.title = event.title
      if (event.lastTool) card.lastTool = runningCall(state.tools.set, event.lastTool)
      if (event.usage) card.usage = mergeUsage(card.usage, event.usage)
      if (event.summary) {
        card.summary = event.summary
        dropEchoedProse(state, card)
      }
      if (event.outcome) card.outcome = event.outcome
      if (event.phase === 'ended') card.running = false
      // The dispatch can become known after the card was placed, so placement is re-checked each
      // phase.
      rehome(state, card)
      reclaimChildRows(state, card)
      return
    }

    case 'activity': {
      state.activity = {
        phase: event.phase,
        ...(event.detail !== undefined ? { detail: event.detail } : {}),
      }
      return
    }

    case 'tool_call': {
      // A sub-agent's own calls arrive in the parent stream; they go on its card when the card is
      // here.
      const owner = event.parentToolCallId ? cardFor(state, event.parentToolCallId) : undefined
      if (owner) {
        messageCall(state, event.id, null, false)
        // Card rows carry no memoryPath: SubAgentToolRow has none and card rows draw no memory
        // badge.
        owner.body.push({
          kind: 'tool',
          callId: event.id,
          name: event.name,
          ...(event.displayName === undefined ? {} : { displayName: event.displayName }),
          summary: event.summary,
          ...(event.run === undefined ? {} : { run: { ...event.run } }),
        })
        owner.lastTool = runningCall(state.tools.set, event.name)
        // Indexed so a replay can tell this call was already applied (transcript.ts).
        // A card dispatched by this call may already be waiting for it.
        state.cardTools[event.id] = owner.agentId
        adoptOrphans(state, event.id)
        return
      }
      closeStreaming(state)
      // Derive activity from the call instead of emitting a duplicate event per adapter.
      state.activity = {
        phase: 'tool',
        detail: event.toolSaid ?? runningCall(state.tools.set, event.name),
      }
      const id = nextId(state, 'tool')
      const own = ownToolOf(state.tools.set, event.name)
      state.items.push({
        kind: 'tool',
        id,
        callId: event.id,
        name: event.name,
        ...(own === null ? {} : { own }),
        ...(event.toolSaid === undefined ? {} : { toolSaid: event.toolSaid }),
        ...(event.displayName === undefined ? {} : { displayName: event.displayName }),
        summary: event.summary,
        result: null,
        ...(event.run === undefined ? {} : { run: { ...event.run } }),
        ...(event.memoryPath === undefined ? {} : { memoryPath: event.memoryPath }),
        // A stop key, not a sign of detachment; see ToolItem.stopKey.
        ...(event.backgroundId === undefined ? {} : { stopKey: event.backgroundId }),
      })
      state.toolItems[event.id] = id
      // A recognised messaging call: the host's row lands on it later (landOutgoing) or already
      // did.
      const outgoing = outgoingToolOf(state, event.name, event.summary)
      if (outgoing !== null) {
        const row = itemById(state, id)
        if (row?.kind === 'tool') row.outgoing = claimAhead(state, outgoing, event.summary)
      }
      // Marks a sub-agent's call drawn at top level because its card is not here yet.
      if (event.parentToolCallId) {
        const row = itemById(state, id)
        if (row?.kind === 'tool') row.parentToolCallId = event.parentToolCallId
      }
      const registered = itemById(state, id)
      messageCall(
        state,
        event.id,
        registered?.kind === 'tool' ? registered : null,
        outgoing === 'message_agent' && event.parentToolCallId === undefined,
      )
      // This row may be the dispatch a sub-agent card waits for: cards bind by id, whichever is
      // first.
      adoptOrphans(state, event.id)
      // Same for a workflow run waiting for this row.
      adoptWorkflows(state, event.id)
      return
    }

    case 'tool_result': {
      messageResult(
        state,
        event.id,
        event.messageAct,
        event.ok,
        event.parentToolCallId !== undefined,
      )
      // A detached receipt keeps the provider's `ok`; the detachment is recorded beside it.
      const detached = detachment(event)
      // The child's results follow the child's calls, wherever those went.
      const owner = event.parentToolCallId ? cardFor(state, event.parentToolCallId) : undefined
      const nested = owner?.body.find(
        (row): row is SubAgentToolRow => row.kind === 'tool' && row.callId === event.id,
      )
      if (nested) {
        // Card rows carry no duration: SubAgentToolRow.result is {summary, ok}.
        nested.run = mergeRun(nested.run, event.run)
        nested.result = { summary: event.summary, ok: event.ok }
        tellItsRefusal(state, nested.name, event.summary, false)
        if (detached) nested.background = { ...nested.background, ...detached }
        // A sub-agent's call draws no outgoing card, so parked rows are dropped, not left to a
        // later call.
        dropRowsAhead(state)
        return
      }
      const item = itemById(state, state.toolItems[event.id])
      if (item?.kind === 'tool') {
        item.run = mergeRun(item.run, event.run)
        // `=== undefined` keeps a duration of 0.
        item.result = {
          summary: event.summary,
          ok: event.ok,
          at,
          ...(event.durationMs === undefined ? {} : { durationMs: event.durationMs }),
        }
        delete item.refusalRail
        // A settled call is no longer what the turn is doing: the pill names the newest call still
        // open, or nothing.
        if (state.activity?.phase === 'tool') {
          const open = [...state.items]
            .reverse()
            .find((one) => one.kind === 'tool' && toolOutcome(one) === 'running')
          state.activity =
            open?.kind === 'tool'
              ? { phase: 'tool', detail: open.toolSaid ?? runningCall(state.tools.set, open.name) }
              : null
        }
        // The call's own row says that it wasn't done, with the reason when opened.
        const told = tellItsRefusal(state, item.name, event.summary, true, (rail, line) => {
          if (rail === 'that-agent-is-you' || rail === 'that-server-may-have-it')
            item.refusalRail = rail
          removeRows(state, [line])
        })
        if (told !== null) item.told = told
        const how = item.own === undefined || drawsAsACard(item) ? undefined : undoneBy(item)
        if (item.own !== undefined && how !== undefined)
          item.undone = { how, says: undoneSays(item.own, how) }
        else delete item.undone
        settleTheGive(state, item)
        // Merged so an ending from background_work, which may arrive before this receipt, is kept.
        if (detached) item.background = { ...item.background, ...detached }
        // Claude names the stop key only on a detached receipt (Codex gives it on the call).
        // A receipt without one leaves the key as it was.
        if (event.backgroundId !== undefined) item.stopKey = event.backgroundId
        return
      }
      // A result with no call is shown, not dropped. Its call came before the retained rows,
      // so parked rows are cleared rather than claimed by a later call.
      dropRowsAhead(state)
      state.items.push({
        kind: 'tool',
        id: nextId(state, 'tool'),
        callId: event.id,
        name: '(result without a call)',
        summary: '',
        result: { summary: event.summary, ok: event.ok },
        ...(detached ? { background: detached } : {}),
      })
      return
    }

    // Merge workflow phases and agents into the retained run, never a second row.
    // The registry and tool row share the same run object; attach when its call is known.
    case 'workflow_run': {
      const known = state.workflows[event.taskId]
      const run: WorkflowRunCard = known ?? {
        taskId: event.taskId,
        phases: [],
        agents: [],
        running: true,
      }
      if (known === undefined) state.workflows[event.taskId] = run
      run.run = mergeRun(run.run, event.run)
      if (event.toolUseId !== undefined) run.toolUseId = event.toolUseId
      if (event.name !== undefined) run.name = event.name
      if (event.description !== undefined) run.description = event.description
      if (event.outputFile !== undefined) run.outputFile = event.outputFile
      if (event.usage !== undefined) run.usage = event.usage
      if (event.droppedAgents !== undefined && event.droppedAgents > 0)
        run.droppedAgents = event.droppedAgents
      run.phases = [...mergeWorkflowPhases(run.phases, event.phases)]
      const agents = event.agents?.map((agent) =>
        agent.lastTool === undefined
          ? agent
          : { ...agent, lastTool: runningCall(state.tools.set, agent.lastTool) },
      )
      run.agents = [...mergeWorkflowAgents(run.agents, agents)]
      // A non-terminal frame after stopOpenToolCalls marked the run unfinished means it is still
      // alive.
      if (event.outcome === undefined && run.unfinished === true) {
        run.running = true
        delete run.unfinished
      }
      if (event.outcome !== undefined) {
        run.outcome = event.outcome
        run.running = false
        delete run.unfinished
      }
      // Re-tried on every frame: the run binds to its launching row by id, whichever arrives first.
      attachWorkflow(state, run)
      return
    }
  }
}
