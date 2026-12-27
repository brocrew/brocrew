import { computed, ref, shallowReactive, watch, type ComputedRef, type Ref } from 'vue'
import type { RunTarget } from '../lib/panel-runs'
import type {
  ChildWorkInput,
  ChildWorkResult,
  ToolAnswer,
  WorkflowOutputResult,
} from '../../../shared/runtime-ipc'
import type { SessionRecord } from '../lib/session-record'
import { drawsAsACard } from '../lib/draws-as-a-card'
import {
  receiptOf,
  type ToolItem,
  type TranscriptItem,
  type WorkflowRunCard,
} from '../lib/transcript'

/** The part of ConversationPane's props these overlays read. */
export interface OverlayProps {
  readonly record: SessionRecord
  readonly onReadWorkflowOutput?: (taskId: string) => Promise<WorkflowOutputResult>
  readonly onReadChildWork?: (what: ChildWorkInput) => Promise<ChildWorkResult>
  readonly onReadToolAnswer?: (toolCallId: string) => Promise<ToolAnswer | null>
}

/** Which overlay ConversationPane has open, each bound to the conversation that opened it. */
export function useConversationOverlays(
  props: OverlayProps,
  transcript: ComputedRef<SessionRecord['transcript']>,
  canAsk: () => boolean,
) {
  const ofThisConversation = <Held extends { sessionId: string }>(held: Ref<Held | null>) =>
    computed(() => (held.value?.sessionId === props.record.sessionId ? held.value : null))

  /**
   * One image viewer for the transcript and the Assets index. It carries its session id because
   * the pane is not keyed by conversation: openFor hides it elsewhere, and the watcher clears it.
   */
  const viewing = ref<{ sessionId: string; path: string; prompt?: string } | null>(null)

  const openFor = ofThisConversation(viewing)

  /**
   * Carries the session id, as viewing does, so a sheet does not stay open over another
   * conversation.
   */

  // Keep the reader attached to the conversation that opened it.
  const inputsFor = ref<string | null>(null)
  const inputsOpen = computed(() =>
    inputsFor.value === props.record.sessionId ? props.record.meta : null,
  )

  // Keep workflow output bound to the conversation that opened it.
  const readingOutput = ref<{
    sessionId: string
    workflow: string
    result: WorkflowOutputResult
  } | null>(null)

  const outputFor = ofThisConversation(readingOutput)

  /**
   * Which copy an opened run is read from: the conversation as it is now, which the side panel's
   * rows come from, or the page being read, which a transcript row comes from. They are one copy at
   * the newest page; after paging back they differ, and a run is read whole from the one it came from.
   */
  type Copy = 'now' | 'page'
  const copyOf = (from: Copy) => (from === 'now' ? props.record.control : transcript.value)
  const runFrom = ref<Copy>('now')
  const runCopy = computed(() => copyOf(runFrom.value))

  /** The one run the Run sheet shows, bound to the conversation that opened it. */
  type RunKind = 'tool' | 'plan' | 'workflow' | 'background'
  const reading = ref<{ sessionId: string; kind: RunKind; id: string } | null>(null)
  const selectedRun = <T>(kind: RunKind, read: (id: string) => T | undefined) =>
    computed(() => {
      const chosen = reading.value
      if (chosen?.sessionId !== props.record.sessionId || chosen.kind !== kind) return undefined
      return read(chosen.id)
    })

  const workflowFor = selectedRun('workflow', (id) => runCopy.value.workflows[id])
  function backgroundRun(id: string, from: Copy = runFrom.value) {
    const copy = copyOf(from)
    const past = copy.background.history?.find((one) => one.id === id)
    if (past?.outcome !== undefined || past?.unfinished) return past
    return copy.background.running.find((one) => one.id === id) ?? past
  }
  const backgroundFor = selectedRun('background', (id) => backgroundRun(id))
  const toolFor = selectedRun('tool', (id) =>
    runCopy.value.items.find((item) => item.kind === 'tool' && item.callId === id),
  )
  const planFor = selectedRun('plan', (id) =>
    runCopy.value.items.find((item) => item.kind === 'plan' && item.id === id),
  )

  /** What a sub-agent did, with the same sessionId guard as viewing. */
  const readingChild = ref<{
    sessionId: string
    label: string
    /** The child to refresh; null for task-owned journals or scripts. */
    agentId: string | null
    result: ChildWorkResult
  } | null>(null)

  const childFor = ofThisConversation(readingChild)

  /**
   * answer may be null inside a non-null value: the person asked and the app holds nothing.
   * A null value means nobody asked.
   */
  const readingAnswer = ref<{
    sessionId: string
    name: string
    answer: ToolAnswer | null
    /** The row's result summary (receiptOf), for ToolAnswerViewer's shortForm. */
    shortForm: string | null
    /** The call's tool row for the panel; null when there is none or it draws as a card. */
    call: (ToolItem & Pick<TranscriptItem, 'at'>) | null
  } | null>(null)
  // Keep only answers the person opened, so closing the viewer does not discard their content.
  const heldAnswers = shallowReactive(new Map<string, ToolAnswer>())
  const answerKey = (sessionId: string, callId: string): string => `${sessionId}\n${callId}`
  /** The workflow run a call launched; that run stands as its whole answer. */
  const workflowLaunchedBy = (callId: string, from: Copy = 'page'): WorkflowRunCard | undefined =>
    Object.values(copyOf(from).workflows).find((run) => run.toolUseId === callId)
  const canReadToolAnswer = (callId: string, from: Copy = 'page'): boolean =>
    workflowLaunchedBy(callId, from) !== undefined ||
    canAsk() ||
    heldAnswers.has(answerKey(props.record.sessionId, callId))

  const answerFor = ofThisConversation(readingAnswer)

  let answerRequest = 0
  function closeToolAnswer(): void {
    answerRequest++
    readingAnswer.value = null
  }

  watch(
    () => props.record.sessionId,
    () => {
      viewing.value = null
      readingOutput.value = null
      // A background run stays selected; the session match hides its sheet elsewhere.
      if (reading.value?.kind !== 'background') reading.value = null
      readingChild.value = null
      closeToolAnswer()
    },
  )

  async function openWorkflowOutput(
    taskId: string,
    workflow: string,
    shortMiss = false,
  ): Promise<boolean> {
    const read = props.onReadWorkflowOutput
    if (!read) return false
    // Keep the result with the conversation that requested it.
    const sessionId = props.record.sessionId
    const result = await read(taskId)
    if (!shortMiss || result.ok) readingOutput.value = { sessionId, workflow, result }
    return result.ok
  }

  async function openChildWork(
    what: ChildWorkInput,
    label: string,
    shortMiss = false,
  ): Promise<boolean> {
    const read = props.onReadChildWork
    if (!read) return false
    // Captured before the await, exactly as above.
    const sessionId = props.record.sessionId
    const agentId = what.part === 'transcript' ? what.agentId : null
    const result = await read(what)
    if (!shortMiss || result.ok) readingChild.value = { sessionId, label, agentId, result }
    return result.ok
  }

  function closeImage(): void {
    viewing.value = null
  }

  function closeWorkflowOutput(): void {
    readingOutput.value = null
  }

  function closeChildWork(): void {
    readingChild.value = null
  }

  async function refreshChildWork(): Promise<void> {
    const read = props.onReadChildWork
    const open = readingChild.value
    if (!read || !open || open.agentId === null) return
    const result = await read({ part: 'transcript', agentId: open.agentId })
    const still = readingChild.value
    if (!still || still.sessionId !== open.sessionId || still.agentId !== open.agentId) return
    readingChild.value = { ...still, result }
  }

  function closePanelRun(): void {
    reading.value = null
  }

  /** Open a run from the side panel, which lists the conversation as it is now, or from `from`. */
  async function openPanelRun(run: RunTarget, from: Copy = 'now'): Promise<boolean> {
    closePanelRun()
    runFrom.value = from
    const copy = copyOf(from)
    const callId =
      run.kind === 'tool'
        ? run.id
        : run.kind === 'background'
          ? backgroundRun(run.id)?.toolCallId
          : undefined
    if (callId && copy.items.some((item) => item.kind === 'tool' && item.callId === callId)) {
      reading.value = { sessionId: props.record.sessionId, kind: 'tool', id: callId }
      return true
    }
    if (run.kind === 'background') {
      const work = backgroundRun(run.id)
      if (work?.run?.input || work?.run?.progress || work?.run?.result) {
        reading.value = { sessionId: props.record.sessionId, kind: 'background', id: run.id }
        return true
      }
    }
    if (
      run.kind === 'checklist' &&
      copy.items.some((item) => item.kind === 'plan' && item.id === run.id)
    ) {
      reading.value = { sessionId: props.record.sessionId, kind: 'plan', id: run.id }
      return true
    }
    if (run.kind === 'agent' && props.onReadChildWork) {
      return openChildWork({ part: 'transcript', agentId: run.id }, run.label, true)
    }
    if (run.kind === 'workflow' && copy.workflows[run.id]) {
      reading.value = { sessionId: props.record.sessionId, kind: 'workflow', id: run.id }
      return true
    }
    return false
  }

  /** Synchronous, so a caller's checks, this lookup and the viewer write run together. */
  function openLaunchedWorkflow(toolCallId: string, name: string, from: Copy = 'page'): boolean {
    const workflow = workflowLaunchedBy(toolCallId, from)
    if (!workflow) return false
    closeToolAnswer()
    void openPanelRun({ kind: 'workflow', id: workflow.taskId, label: workflow.name || name }, from)
    return true
  }

  /**
   * The session id is captured before the await so a late answer is not shown over another
   * conversation. It opens even when the read answers null, so the panel can say nothing is held.
   */
  async function openToolAnswer(
    toolCallId: string,
    name: string,
    from: Copy = 'page',
  ): Promise<void> {
    if (openLaunchedWorkflow(toolCallId, name, from)) return
    const read = props.onReadToolAnswer
    const sessionId = props.record.sessionId
    const request = ++answerRequest
    const key = answerKey(sessionId, toolCallId)
    const held = heldAnswers.get(key)
    if (!read && held === undefined) return
    // Read before the await, with the session id; receiptOf also finds sub-agent rows.
    const shortForm = receiptOf(copyOf(from), toolCallId)
    const call =
      copyOf(from).items.find(
        (item): item is ToolItem & TranscriptItem =>
          item.kind === 'tool' && item.callId === toolCallId && !drawsAsACard(item),
      ) ?? null
    const answer = held ?? (await read?.(toolCallId)) ?? null
    if (answer !== null) heldAnswers.set(key, answer)
    if (request !== answerRequest || props.record.sessionId !== sessionId) return
    // The call's workflow may have arrived during the read.
    if (openLaunchedWorkflow(toolCallId, name, from)) return
    readingAnswer.value = { sessionId, name, answer, shortForm, call }
  }

  function openImage(item: { path?: string; prompt?: string }): void {
    if (!item.path) return
    viewing.value = {
      sessionId: props.record.sessionId,
      path: item.path,
      ...(item.prompt ? { prompt: item.prompt } : {}),
    }
  }

  return {
    closeImage,
    openFor,
    inputsFor,
    inputsOpen,
    workflowFor,
    backgroundFor,
    planFor,
    toolFor,
    closeWorkflowOutput,
    outputFor,
    closeChildWork,
    refreshChildWork,
    childFor,
    closeToolAnswer,
    answerFor,
    openWorkflowOutput,
    openChildWork,
    openPanelRun,
    runFrom,
    runCopy,
    closePanelRun,
    openToolAnswer,
    canReadToolAnswer,
    openImage,
  }
}
