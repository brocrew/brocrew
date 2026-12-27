<script setup lang="ts">
import type { HandedPath } from '../../../shared/attachment-contracts'
import type { SendIntent } from '../lib/session-store-contract'
import { agentName } from '../../../shared/runtime-ipc'

import { computed, nextTick, provide, reactive, ref } from 'vue'

import { attachmentsNotRestored, joiningTheBox, withTheseToo } from '../lib/drafts'
import { TAB_OF_THE_BAND } from '../lib/drawer'
import {
  controlHoldsTheStart,
  profileItRunsAs,
  requestDraft,
  type RequestDraft,
} from '../lib/session-record'
import {
  GO_AHEAD_LABEL,
  GO_AHEAD_MESSAGE,
  GO_AHEAD_NOTE,
  LEAVE_PLAN_LABEL,
  LEAVE_PLAN_TITLE,
} from '../lib/plan-mode'
import { owedInConversation } from '../lib/owed-here'
import { usePersonsQueue } from '../lib/persons-queue'
import { sessionPanel } from '../lib/session-panel'
import { aSurfaceMayOpenADocument } from '../lib/opening-a-document'
import { A_COMMAND_HAS_NOT_ANSWERED } from '../lib/session-store'
import ActivityPill from './ActivityPill.vue'
import ImageViewer from './ImageViewer.vue'
import CanonicalDocumentOverlay from './CanonicalDocumentOverlay.vue'
import { provideShownFiles } from '../composables/useShownFiles'
import WorkflowEntry from './WorkflowEntry.vue'
import PlanEntry from './PlanEntry.vue'
import ToolEntry from './ToolEntry.vue'
import SheetShell from './SheetShell.vue'
import ChildWorkViewer from './ChildWorkViewer.vue'
import ToolAnswerViewer from './ToolAnswerViewer.vue'
import RunInput from './RunInput.vue'
import OverlayHost, { useModalDepth } from './OverlayHost.vue'
import AgentInputPopup from './AgentInputPopup.vue'
import { READ_WHAT_THE_MODEL_GOT } from '../lib/agent-inputs'
import PromptComposer from './PromptComposer.vue'
import ModelPicker from './ModelPicker.vue'
import { DROP_TO_ATTACH } from '../composables/useComposerHanding'
import { folderToShow } from '../lib/show-its-folder'
import { useEscapeStopsTheTurn } from '../composables/useEscapeStopsTheTurn'
import ConversationMain from './ConversationMain.vue'
import SessionDrawer from './SessionDrawer.vue'
import type { PanelFromThePane } from './SessionPanel.vue'
import SignInPanel from './SignInPanel.vue'
import ServerConnectionPart from './ServerConnectionPart.vue'
import ErrorDetails from './ErrorDetails.vue'
import { recordFailureWords } from '../lib/front-door-words'
import { DISCONNECTED_BLOCK } from '../lib/send-refusals'
import ProviderSetupProgress from './ProviderSetupProgress.vue'
import SessionHeader from './SessionHeader.vue'
import SessionShelf from './SessionShelf.vue'
import TranscriptView from './TranscriptView.vue'
import { onAServer } from '@brobot2/shared'
import { useClientMessagePaths } from '../composables/useMessagePaths'
import { useProviderConnections } from '../composables/useProviderConnections'
import { useConversationSignIn } from '../composables/useConversationSignIn'
import { useConversationOverlays } from '../composables/useConversationOverlays'
import { useToolRowControls } from '../composables/useToolRowControls'
import { useDrawerFit } from '../composables/useDrawerFit'
import { useConversationCast } from '../composables/useConversationCast'
import { usePaneAgentState } from '../composables/usePaneAgentState'
import { useComposerFacts } from '../composables/useComposerFacts'
import { aTurnIsRunning } from '../lib/composer-state'
import { HELD_WHILE_AWAY } from '../lib/held-while-away'
import type { ConversationPaneEmits, ConversationPaneProps } from '../lib/conversation-pane-props'
import { useRowsWithTheFirstMessage } from '../composables/useRowsWithTheFirstMessage'

/** Reused across records without a key, so each open viewer names its session. */
const props = withDefaults(defineProps<ConversationPaneProps>(), { desktopActions: true })

const emit = defineEmits<ConversationPaneEmits>()

const { paneBody, fit } = useDrawerFit()

const errorWords = computed(() => recordFailureWords(props.record))

const transcript = computed(() => props.record.transcript)

const rowsWithTheFirst = useRowsWithTheFirstMessage(props)

/** Beside the composer unless the conversation's last notice says the same, so it stands once. */
const errorShown = computed(() => {
  const { error } = props.record
  const last = transcript.value.items.filter((item) => item.kind === 'notice').at(-1)
  const saidElsewhere = last?.text === error || refusalLeftToTheBox.value
  return error === DISCONNECTED_BLOCK || saidElsewhere ? null : error
})

/** Controls use the current state even when paging back releases the live tail from the view. */
const control = computed(() => props.record.control)

/** Composer and agent state read the same open cards; the drawer derives its own from control. */
const panel = computed(() => sessionPanel(control.value))
const persons = usePersonsQueue()
/** One count for the header button and the drawer. */
const waitingOnYou = computed(() =>
  owedInConversation(persons, props.record.sessionId, panel.value.unrouted),
)

const { cast, treeFiles, gaveOut, waitsOnPurpose, ownWait, takenIn, goToConversation } =
  useConversationCast(props)

function showTheBand(): void {
  emit('update:drawerTab', TAB_OF_THE_BAND)
  if (!props.drawerOpen) emit('toggleDrawer')
}

async function showTaskSection(): Promise<void> {
  const conversation = props.record.sessionId
  showTheBand()
  await nextTick()
  if (props.record.sessionId !== conversation) return
  const section = paneBody.value?.querySelector<HTMLElement>('[data-cy="card-task"]')
  if (!section) return
  if (section.dataset.folded === 'true') {
    section.querySelector<HTMLButtonElement>('button[aria-expanded="false"]')?.click()
    await nextTick()
  }
  if (!section.isConnected || props.record.sessionId !== conversation) return
  section.scrollIntoView({ block: 'nearest' })
  section.focus({ preventScroll: true })
}

/** Several messages may wait, so a put-back joins the composer's text and files. */
function restoreQueued(text: string, handed: HandedPath[]): void {
  emit('update:draft', joiningTheBox(props.draft, text))
  const merged = withTheseToo(props.handing.staged, handed)
  props.handing.stage(merged.staged)
  if (merged.didNotFit > 0) props.handing.refuse(attachmentsNotRestored(merged.didNotFit))
}

const {
  signInSuperseded,
  signInClient,
  providerName,
  profileSignIn,
  signInRefused,
  refusalHasItsButton,
  serverSignIn,
  refusalLeftToTheBox,
  signInTarget,
  signInRenewedFor,
  signInSetup,
  signInAgain,
  PENDING_CAPABILITY,
  signInNeeded,
  canReopenSignIn,
  signInBarCost,
  signInChangedSays,
} = useConversationSignIn(props, transcript, control, emit)

const {
  canStopBackgroundWork,
  canWatchCommands,
  canReadToolAnswers,
  outputCapability,
  backgroundOutputCapability,
  onWatchCommand,
  tailFor,
  stoppingCall,
  onStopCommand,
} = useToolRowControls(props)

const {
  who,
  ownAgent,
  needsGoAhead,
  agentFacets,
  takenWithoutThisWindow,
  settingsFixed,
  agentState,
  limitMinute,
  stillThinking,
  providerLimit,
  activity,
  lastReport,
  paneFootprint,
} = usePaneAgentState(props, control, panel)

const {
  runsWithoutThisWindow,
  composerState,
  hasQueued,
  compaction,
  canGoAhead,
  GO_AHEAD_WAITS_FOR_AN_ANSWER,
  sendBlocked,
  canTakeAMessage,
  interruptible,
  stopUnansweredWords,
} = useComposerFacts(
  props,
  control,
  panel,
  agentState,
  signInSuperseded,
  who,
  props.desktopActions === false ? () => emit('checkStatus') : undefined,
)

/**
 * Docked on the Open tab, the card's plate already names the agent, so the header drops its own.
 */
const theCardShowsTheAgent = computed(
  () =>
    props.drawerOpen &&
    props.record.meta !== null &&
    fit.value === 'docked' &&
    props.drawerTab === 'open',
)

const goAheadLabel = GO_AHEAD_LABEL
const goAheadNote = GO_AHEAD_NOTE
const goAheadMessage = GO_AHEAD_MESSAGE
const leavePlanLabel = LEAVE_PLAN_LABEL
const leavePlanTitle = LEAVE_PLAN_TITLE

const view = ref<InstanceType<typeof TranscriptView> | null>(null)

const main = ref<InstanceType<typeof ConversationMain> | null>(null)

function focus(itemId: string, behavior?: ScrollBehavior): boolean {
  // A row on a hidden (v-show) tab is found but not scrollable: switch back, scroll next tick.
  const transcript = view.value
  const found = transcript?.focusItem(itemId, behavior) ?? false
  if (main.value?.showConversation() === true && found)
    void nextTick(() => {
      if (view.value === transcript) transcript?.focusItem(itemId, behavior)
    })
  return found
}

/**
 * A person's own Send takes them to the end, where their message appears, and follows from there.
 * What anybody else writes never moves a reader who scrolled up.
 */
function send(...message: [text: string, intent: SendIntent, attachments: HandedPath[]]): void {
  view.value?.toNewest()
  emit('send', ...message)
}
function submit(...message: Parameters<NonNullable<typeof props.submit>>): Promise<void> {
  view.value?.toNewest()
  return props.submit!(...message)
}
function goAhead(): void {
  view.value?.toNewest()
  emit('endPlanMode', goAheadMessage)
}

/** The parent focuses this after a start from the new-conversation screen. */
const composer = ref<InstanceType<typeof PromptComposer> | null>(null)
const messageBlocks = computed(() =>
  props.firstModelPicker?.shown === null
    ? [...sendBlocked.value, { words: 'Choose a connection and model.' }]
    : sendBlocked.value,
)

defineExpose({ focus, focusComposer: () => composer.value?.focus() })

/**
 * A file dropped on the conversation outside the message box goes the box's way. The box keeps its
 * own drags, so one inside it is not passed on twice.
 */
function dragOutsideTheBox(event: DragEvent): boolean {
  const target = event.target
  if (!(target instanceof Element) || target.closest('form.composer') !== null) return false
  return target.closest('[data-cy="main-conversation"]') !== null
}
function dragOnTheConversation(
  event: DragEvent,
  pass: (box: NonNullable<typeof composer.value>) => void,
) {
  if (!dragOutsideTheBox(event)) return
  if (composer.value) pass(composer.value)
}
/** Where the drag is now, so one surface shows the drop look: the box, or the conversation around it. */
const dragIsOverTheConversation = ref(false)
const dragsOnTheConversation = {
  dragenter: (event: DragEvent) => {
    dragIsOverTheConversation.value = dragOutsideTheBox(event)
    dragOnTheConversation(event, (box) => box.onDragEnter(event))
  },
  dragover: (event: DragEvent) => {
    dragIsOverTheConversation.value = dragOutsideTheBox(event)
    dragOnTheConversation(event, (box) => box.onDragOver(event))
  },
  dragleave: (event: DragEvent) => dragOnTheConversation(event, (box) => box.onDragLeave()),
  drop: (event: DragEvent) =>
    dragOnTheConversation(event, (box) => {
      event.preventDefault()
      void box.onDrop(event)
    }),
}

/**
 * Drafts live on the record so they survive a card re-mounting; requestDraft creates on first use.
 */
function draftFor(requestId: string): RequestDraft {
  return requestDraft(props.record, requestId)
}

const overlays = reactive(
  useConversationOverlays(props, transcript, () => canReadToolAnswers.value),
)

/** Provided here because this pane knows the session; WhatTheModelGot injects it. */
if (props.desktopActions !== false) {
  provide(READ_WHAT_THE_MODEL_GOT, (ordinal: number) =>
    signInClient.sessions.whatTheModelGot(props.record.sessionId, ordinal),
  )
}

const documentOverlay = ref<InstanceType<typeof CanonicalDocumentOverlay> | null>(null)
provideShownFiles(props, documentOverlay)

const mayOpenADocument = computed(() => aSurfaceMayOpenADocument(props.onReadResource))

const messagePaths = useClientMessagePaths(
  () => props.record.sessionId,
  () => props.desktopActions !== false,
  {
    away: () => props.record.meta?.liveness.state === 'disconnected',
    open: (resourceId) => void openResource(resourceId),
  },
)

async function openResource(resourceId: string): Promise<void> {
  // The tree or card row, when either lists this resource, gives the viewer its header details.
  const row =
    treeFiles.value?.files.find((file) => file.resourceId === resourceId) ??
    cast.cardFiles.value?.files.find((file) => file.resourceId === resourceId) ??
    null
  await documentOverlay.value?.open(resourceId, row)
}

async function refreshChildWork(): Promise<void> {
  const read = props.onReadChildWork
  const open = overlays.readingChild
  if (!read || !open || open.agentId === null) return
  const result = await read({ part: 'transcript', agentId: open.agentId })
  const still = overlays.readingChild
  if (!still || still.sessionId !== open.sessionId || still.agentId !== open.agentId) return
  overlays.readingChild = { ...still, result }
}

const modalDepth = useModalDepth()
useEscapeStopsTheTurn(
  () => aTurnIsRunning(composerState.value) && interruptible.value,
  () =>
    modalDepth.value > 0 ||
    !!(overlays.openFor || overlays.outputFor || overlays.childFor || overlays.answerFor),
  () => emit('interrupt'),
)

const connections = useProviderConnections(() => props.desktopActions !== false)
/** The folder it works in, for the Files tab: none on a server, whose folders are not here to show. */
const itsFolder = computed(() =>
  fromPane.onServer ? null : folderToShow(props.record.meta?.cwd, props.onRevealPath),
)

function openProviders(): void {
  const provider = props.record.meta?.provider
  if (provider !== undefined) emit('openProviders', provider)
}

/** Getters, so the changing fields stay reactive. */
const fromPane: PanelFromThePane = {
  canOpenInputs: true,
  get approvalSaving() {
    return props.record.busy
  },
  get fixed() {
    return settingsFixed.value
  },
  get onServer() {
    const { provider, connectionId } = props.record.meta ?? {}
    return onAServer(
      connections.value.find((row) => row.provider === provider && row.id === connectionId),
    )
  },
  get recorded() {
    return props.record.phase === 'recorded'
  },
  /** A record that is still opening has not had its first reading: it holds no jobs yet. */
  get jobsRead() {
    return props.record.phase !== 'opening'
  },
  get pickModel() {
    return props.pickModel
  },
  get facets() {
    return agentFacets.value
  },
  get agentState() {
    return agentState.value
  },
  get named() {
    return props.named ?? null
  },
  get shown() {
    return transcript.value
  },
  get ownWait() {
    return ownWait.value
  },
  get providerLimit() {
    return providerLimit.value
  },
  get titleHistory() {
    return props.titleHistory
  },
  get taskPageSource() {
    return props.taskPageSource
  },
  get canOpenDocument() {
    return mayOpenADocument.value
  },
  get canStopBackgroundWork() {
    return canStopBackgroundWork.value
  },
  get onStopBackgroundWork() {
    return props.onStopBackgroundWork
  },
  onOpenRun: overlays.openPanelRun,
  get compaction() {
    return compaction.value
  },
}
/** This computer's file manager can't show a folder that is on a server. */
const revealPath = computed(() => (fromPane.onServer ? undefined : props.onRevealPath))
</script>

<template>
  <!-- Put the reading theme on the whole pane, including the drawer, so the conversation body, adjacent panel, overlay scrim and image viewer share a coherent surface.

       So the attribute is back where 022 put it, and everything inside the pane inherits it.

       Keep the boundary fixed on the light chat theme: bodies use light surfaces while the header and left menus remain dark chrome. There is no reading-theme toggle to supply a value. -->
  <section
    class="conversation-pane bb-conversation-ground"
    data-cy="conversation-pane"
    :data-session-id="props.record.meta?.sessionId"
    data-chat-theme="light"
  >
    <SessionHeader
      :desktop-actions="props.desktopActions"
      :compact="props.touch"
      :go-back="props.goBack"
      :inactive="props.inactive"
      :agent-name="
        props.touch
          ? agentName(props.record.meta?.profileId ?? null, props.identities ?? null)
          : undefined
      "
      :session="props.record.meta"
      :status="control.status"
      :drawer-open="props.drawerOpen"
      :waiting="waitingOnYou"
      :facets="agentFacets"
      :state="agentState"
      :provider-limit="providerLimit"
      :waits-on-purpose="waitsOnPurpose"
      :own-wait="ownWait"
      :capabilities="props.capabilities"
      :named="props.named ?? null"
      :identity="props.identity"
      :fallback-title="props.fallbackTitle"
      :open-task="props.desktopActions === false ? undefined : showTaskSection"
      :rename="props.rename"
      :archive="props.archive"
      :activity="activity"
      :last-report-at="lastReport"
      :plate="!theCardShowsTheAgent"
      @hand-back="emit('handBack')"
      @delete="emit('delete')"
      @toggle-drawer="emit('toggleDrawer')"
      @check-status="emit('checkStatus')"
    />

    <!-- ⛔ **The shared shelf** — a `flex: 0 0 auto` sibling of `.pane-body`, so it spans
         the transcript AND the companion and takes no horizontal pixels from either. ⚠️ `v-if` on
         `meta`: before the host describes the conversation, the header's *"Starting…"* says it. -->
    <SessionShelf
      v-if="props.record.meta"
      :facets="agentFacets"
      :over-the-question="!props.touch && main?.tab === 'conversation'"
      :over-the-permission="props.touch || (main?.tab ?? 'conversation') === 'conversation'"
    />

    <div
      class="pane-body"
      ref="paneBody"
      :data-drawer="props.drawerOpen"
      :data-fit="fit"
      v-bind="props.inactive ? HELD_WHILE_AWAY : {}"
    >
      <!-- Put the conversation in the main panel's slot while retaining these bindings here; the right panel is its sibling. -->
      <ConversationMain
        ref="main"
        class="pane-main"
        data-cy="reading-surface"
        @dragenter="dragsOnTheConversation.dragenter"
        @dragover="dragsOnTheConversation.dragover"
        @dragleave="dragsOnTheConversation.dragleave"
        @drop="dragsOnTheConversation.drop"
        :conversation="props.record.sessionId"
        :conversation-only="props.touch"
        :forest="props.forest ?? null"
        :forest-pending="props.forestPending"
        :forest-error="props.forestError"
        :forest-window="props.forestWindow"
        :forest-counts="props.forestCounts"
        @forest-window="emit('forestWindow', $event)"
        @refresh-forest="emit('refreshForest')"
        :files="treeFiles"
        :can-open-document="mayOpenADocument"
        :folder="itsFolder"
        :waiting-count="props.waitingCount"
        @open-document="(id) => void openResource(id)"
        @select="
          (conversation) => {
            // ⛔ The one on screen is selected already: asking the door again would re-read a
            // recorded conversation's page and drop the history loaded above it.
            if (conversation !== props.record.sessionId) goToConversation(conversation)
            showTheBand()
          }
        "
      >
        <!-- Key the transcript by conversation so scroll offset and follow state both reset.
             The stick-to-bottom state belongs to the mount and has no setter. -->
        <div
          v-if="composer?.dropping && dragIsOverTheConversation"
          class="conversation-drop"
          data-cy="conversation-drop-target"
        >
          <p>{{ DROP_TO_ATTACH }}</p>
        </div>
        <TranscriptView
          :key="props.record.sessionId"
          ref="view"
          class="live-transcript"
          :items="rowsWithTheFirst"
          :session-id="props.record.sessionId"
          :queued-disclosures="props.record.meta?.queued ?? null"
          :limit-now="limitMinute"
          :who="who"
          :own-agent="ownAgent"
          :identities="props.identities ?? null"
          :provider="props.record.meta?.provider ?? null"
          :can-recover-sign-in="
            refusalHasItsButton &&
            props.record.phase !== 'closing' &&
            profileSignIn !== null &&
            canReopenSignIn
          "
          :sign-in-expired="signInNeeded"
          :sign-in-renewed="signInRenewedFor === props.record.sessionId"
          :recovering-sign-in="
            props.record.busy || signInSetup.busy.value || profileSignIn?.busy !== 'idle'
          "
          :held="props.held"
          :gave-out="gaveOut"
          :footprint="paneFootprint"
          :has-older="props.record.window.hasOlder"
          :turn-aligned="props.record.window.turnAligned"
          :load-older="props.onLoadOlder"
          :take-back="props.onTakeBack"
          :at-tail="props.record.window.atTail"
          :jump-to-latest="props.onJumpToLatest"
          :touch="props.touch"
          :draft-for="draftFor"
          :tail-for="tailFor"
          :can-watch-commands="canWatchCommands"
          :can-open-store="props.desktopActions !== false"
          :files="treeFiles?.files ?? null"
          :taken-in="takenIn"
          :can-open-document="mayOpenADocument"
          :output-capability="outputCapability"
          :background-output-capability="backgroundOutputCapability"
          :can-send-answers="canTakeAMessage && composerState !== 'frozen'"
          :can-stop-commands="canStopBackgroundWork"
          :stopping-call="stoppingCall"
          :can-read-tool-answers="canReadToolAnswers"
          :can-read-tool-answer="overlays.canReadToolAnswer"
          :can-take-a-message="canTakeAMessage"
          :recorded="props.record.phase === 'recorded'"
          :can-cancel-recorded="true"
          :taken-without-this-window="takenWithoutThisWindow"
          :can-answer-questions="true"
          :paths="messagePaths"
          :turn-running="control.status === 'working'"
          :still-thinking="stillThinking"
          :can-stop-turn="aTurnIsRunning(composerState) && interruptible"
          @decide="(id, decision, ordinal) => emit('decide', id, decision, ordinal)"
          @move="(id, decision) => emit('move', id, decision)"
          @respond="(id, response, ordinal) => emit('respond', id, response, ordinal)"
          @take-it-over="emit('takeItOver')"
          @open-image="overlays.openImage"
          @open-conversation="(sessionId, briefOf) => emit('openConversation', sessionId, briefOf)"
          @open-document="(resourceId) => void openResource(resourceId)"
          @open-workflow-output="overlays.openWorkflowOutput"
          @open-child-work="overlays.openChildWork"
          @watch-command="onWatchCommand"
          @stop-command="(callId, key) => void onStopCommand(callId, key)"
          @open-tool-answer="(callId, name) => void overlays.openToolAnswer(callId, name)"
          @cancel-queued="(messageId) => emit('cancelQueued', messageId)"
          @stop-queued="(messageId) => emit('stopQueued', messageId)"
          @open-instructions="emit('showInstructions')"
          @restore-queued="restoreQueued"
          @send-answer="(text) => send(text, 'now', [])"
          @sign-in="signInAgain()"
          @retry-sign-in="emit('reopenSignIn')"
        />

        <!-- This session's own failures, next to the session they belong to rather than at the top
             of the app, where they would be indistinguishable from another chat's. -->
        <p v-if="errorShown" class="pane-error" data-cy="session-error">
          {{ errorWords ?? errorShown }}
        </p>
        <ErrorDetails v-if="errorShown && errorWords" :detail="errorShown" />
        <ErrorDetails
          v-else-if="errorShown && props.record.errorDetail"
          :detail="props.record.errorDetail"
        />
        <div
          v-if="serverSignIn.saysWhy.value && serverSignIn.server.value"
          class="pane-sign-in"
          data-cy="pane-server-sign-in"
        >
          <ServerConnectionPart
            :connection="serverSignIn.server.value"
            :actions="['check']"
            :access="serverSignIn.access.value!"
            half="said"
          />
          <ServerConnectionPart
            v-if="serverSignIn.access.value!.authBusy.value === 'checking'"
            :connection="serverSignIn.server.value"
            :actions="['check']"
            :access="serverSignIn.access.value!"
            half="actions"
          />
        </div>
        <ProviderSetupProgress
          v-if="signInRefused && signInTarget === props.record.sessionId"
          :state="signInSetup.state.value"
          :error="signInSetup.error.value"
        />
        <button
          v-if="signInRefused && signInTarget === props.record.sessionId && signInSetup.busy.value"
          type="button"
          class="bb-button"
          @click="signInSetup.cancel()"
        >
          Cancel sign-in
        </button>
        <div
          v-if="profileSignIn && signInNeeded && !refusalHasItsButton"
          class="pane-sign-in"
          data-cy="pane-sign-in"
        >
          <SignInPanel
            :display-name="providerName(props.record.meta!.provider)"
            :state="profileSignIn.auth"
            :sign-in="
              props.capabilities?.[props.record.meta!.provider]?.signIn ?? PENDING_CAPABILITY
            "
            :reprovision="
              props.capabilities?.[props.record.meta!.provider]?.reprovisionAuth ??
              PENDING_CAPABILITY
            "
            :busy="profileSignIn.busy"
            :notice="profileSignIn.notice"
            :notice-summary="profileSignIn.noticeSummary"
            :offer-providers="
              (props.capabilities?.[props.record.meta!.provider]?.signIn.state ?? 'available') !==
              'available'
            "
            @open-providers="openProviders()"
            @check="profileSignIn.checkAgain()"
            @reprovision="profileSignIn.copyMachineSignIn()"
            @sign-in="profileSignIn.signIn()"
            @cancel-sign-in="profileSignIn.cancel()"
          />
        </div>
        <!-- An unanswered command is reported separately from failures. Its answer card keeps
             its own pending state even after the command stops counting as busy. -->
        <p v-if="props.record.unanswered > 0" class="pane-unanswered" data-cy="session-unanswered">
          {{ A_COMMAND_HAS_NOT_ANSWERED }}
        </p>

        <!-- A renewed credential can invalidate a child's sign-in without identifying an account.
             Explain the cost and offer a reopen. For a person's own turn the person chooses, since
             reopening settles open cards, loses session grants and may lose ultracode. Held agent
             words use the host's reopen rules. -->
        <div v-if="signInSuperseded" class="sign-in-bar" data-cy="sign-in-superseded">
          <div class="sign-in-bar-lines">
            <p class="sign-in-bar-note">
              {{ signInChangedSays }}
            </p>
            <p class="sign-in-bar-cost" data-cy="sign-in-cost">{{ signInBarCost }}</p>
          </div>
          <button
            v-if="props.desktopActions !== false"
            class="sign-in-bar-button"
            type="button"
            :disabled="!canReopenSignIn"
            :title="
              canReopenSignIn
                ? 'Close this conversation and open it again on the current sign-in.'
                : signInBarCost
            "
            data-cy="sign-in-reopen-button"
            @click="emit('reopenSignIn')"
          >
            Reopen on the current sign-in
          </button>
        </div>

        <!-- What the agent is doing right now: above the composer, so it never fights the
             streaming caret and never pushes the conversation around as it changes. -->
        <ActivityPill :line="activity" />

        <!-- `AgentCard` draws background work and schedule bars from the same `control` projection and Stop gate the pane hands to the drawer. Template comments enter SSR markup, so keep them free of quoted runtime messages. -->

        <!-- Go-ahead belongs beside the composer because it can precede a plan document and
             survives re-proposals. It neither holds a turn open nor blocks an unattended run. -->
        <div
          v-if="needsGoAhead && props.desktopActions !== false"
          class="plan-bar"
          data-cy="plan-go-ahead"
        >
          <p class="plan-bar-note">{{ goAheadNote }}</p>
          <button
            class="plan-bar-button"
            type="button"
            :disabled="!canGoAhead"
            :title="
              canGoAhead
                ? goAheadNote
                : signInSuperseded
                  ? 'Reopen this conversation on the current sign-in first.'
                  : composerState === 'idle'
                    ? GO_AHEAD_WAITS_FOR_AN_ANSWER
                    : 'Wait for the current turn to finish, then start work.'
            "
            data-cy="plan-go-ahead-button"
            @click="goAhead"
          >
            {{ goAheadLabel }}
          </button>
          <!-- Leaving plan mode uses the same transition without sending a go-ahead message. -->
          <button
            class="plan-bar-leave"
            type="button"
            :disabled="props.record.busy"
            :title="leavePlanTitle"
            data-cy="plan-leave-button"
            @click="emit('endPlanMode')"
          >
            {{ leavePlanLabel }}
          </button>
        </div>

        <ModelPicker
          v-if="props.firstModelPicker"
          class="first-model"
          :class="{ compact: props.touch }"
          :key="`first-model-${props.record.sessionId}`"
          v-bind="props.firstModelPicker"
        />

        <!-- Keyed by conversation, so switching REBUILDS the field instead of re-pointing it.
             Keeping one textarea alive across a switch left one thing behind that the draft prop
             cannot reach: an in-progress IME composition. Vue's v-model refuses to write a new
             value into a composing field, then replays the composed text through whatever handler
             is bound when the composition ends — so a half-typed Japanese word begun in thread A
             committed into thread B's draft. The draft itself survives the rebuild because it
             lives in the book, not in here. -->
        <PromptComposer
          :key="props.record.sessionId"
          ref="composer"
          :state="composerState"
          :interruptible="interruptible"
          :stop-and-send="!runsWithoutThisWindow"
          :who="who"
          :draft="props.draft"
          :submit="props.submit && submit"
          :send-away="props.sendAway?.bind(null, props.record.sessionId)"
          :awaiting-send="props.awaitingSend"
          :blocked="messageBlocks"
          :handing="props.handing"
          :cwd="props.cwd"
          :can-attach="true"
          :quiet-drop="dragIsOverTheConversation"
          :has-queued="hasQueued"
          :stop-unanswered="stopUnansweredWords"
          :touch="props.touch"
          :compact="props.touch"
          @send="send"
          @interrupt="emit('interrupt')"
          @update:draft="(text) => emit('update:draft', text)"
        />
        <template #waiting><slot name="waiting" /></template>
      </ConversationMain>

      <!-- The drawer reads current control state so scrolling into history cannot change the
           controls that apply to the live conversation. -->
      <SessionDrawer
        :from-pane="fromPane"
        v-if="props.drawerOpen && props.record.meta"
        @open-document="(resourceId) => void openResource(resourceId)"
        :session="props.record.meta"
        :state="control"
        :session-ref="control.ref"
        :status="control.status"
        :capabilities="props.capabilities"
        :waiting="waitingOnYou"
        :work="props.work ?? null"
        :identities="props.identities ?? null"
        :tab="props.drawerTab"
        :fit="fit"
        @update:tab="(tab) => emit('update:drawerTab', tab)"
        @navigate="focus"
        @compact-now="(intent) => emit('compactNow', intent)"
        @open-asset="overlays.openImage"
        :on-reveal-path="revealPath"
        :on-read-config-file="props.onReadConfigFile"
        @refresh-config="emit('refreshConfig')"
        @open-inputs="overlays.inputsFor = props.record.sessionId"
        @open-book="(profile) => emit('openBook', profile)"
        @set-approval-mode="(mode) => emit('setApprovalMode', mode)"
        @set-session-setting="(body) => emit('setSessionSetting', body)"
      />
    </div>

    <!-- One image, from either entrance. `OverlayHost` owns the chrome — Esc, the backdrop,
         the focus trap — so this is only the thing on it. -->
    <OverlayHost v-if="overlays.openFor" label="Image" @close="overlays.viewing = null">
      <ImageViewer
        :path="overlays.openFor.path"
        :prompt="overlays.openFor.prompt"
        @close="overlays.viewing = null"
      />
    </OverlayHost>

    <!-- Workflow documents use the same overlay chrome and Markdown and Raw views. -->
    <OverlayHost
      v-if="overlays.workflowFor || overlays.planFor || overlays.toolFor || overlays.backgroundFor"
      :label="overlays.workflowFor ? 'Workflow' : overlays.planFor ? 'Checklist' : 'Run'"
      @close="overlays.closePanelRun"
    >
      <SheetShell glyph="↳" style="--sheet-width: 780px" @close="overlays.closePanelRun">
        <template #header
          ><strong>{{
            overlays.workflowFor ? 'Workflow' : overlays.planFor ? 'Checklist' : 'Run'
          }}</strong></template
        >
        <template #body>
          <RunInput
            v-if="overlays.backgroundFor"
            :pending-output="
              !('outcome' in overlays.backgroundFor && overlays.backgroundFor.outcome) &&
              !('unfinished' in overlays.backgroundFor && overlays.backgroundFor.unfinished) &&
              overlays.runCopy.background.running.some(
                (work) => work.id === overlays.backgroundFor?.id,
              )
            "
            :text="overlays.backgroundFor.run?.input"
            :progress="overlays.backgroundFor.run?.progress"
            :result="overlays.backgroundFor.run?.result"
          />
          <PlanEntry v-if="overlays.planFor?.kind === 'plan'" :item="overlays.planFor" embedded />
          <ToolEntry
            v-if="overlays.toolFor?.kind === 'tool'"
            :key="overlays.toolFor.callId"
            :item="overlays.toolFor"
            :paths="messagePaths"
            opened
            :tail="tailFor(overlays.toolFor.callId)"
            :can-watch="canWatchCommands"
            :output-capability="outputCapability"
            :background-output-capability="backgroundOutputCapability"
            :can-stop="canStopBackgroundWork"
            :stopping="stoppingCall(overlays.toolFor.callId)"
            :can-read-answer="overlays.canReadToolAnswer(overlays.toolFor.callId, overlays.runFrom)"
            :can-open-child="!!props.onReadChildWork"
            :can-open-output="!!props.onReadWorkflowOutput"
            @open-child="overlays.openChildWork"
            @open-output="overlays.openWorkflowOutput"
            @watch="onWatchCommand"
            @stop="onStopCommand"
            @open-answer="
              (callId, name) => {
                const from = overlays.runFrom
                overlays.closePanelRun()
                void overlays.openToolAnswer(callId, name, from)
              }
            "
          />
          <WorkflowEntry
            v-if="overlays.workflowFor"
            embedded
            :run="overlays.workflowFor"
            :paths="messagePaths"
            opened
            :can-open-child="!!props.onReadChildWork"
            :can-open-output="!!props.onReadWorkflowOutput"
            @open-child="overlays.openChildWork"
            @open-output="overlays.openWorkflowOutput"
          />
        </template>
      </SheetShell>
    </OverlayHost>

    <OverlayHost
      v-if="overlays.outputFor"
      label="Workflow output"
      @close="overlays.readingOutput = null"
    >
      <ChildWorkViewer
        :output="overlays.outputFor.result"
        :label="overlays.outputFor.workflow"
        @close="overlays.readingOutput = null"
      />
    </OverlayHost>

    <!-- The shared document overlay uses this conversation for its open resource scope. -->
    <CanonicalDocumentOverlay
      ref="documentOverlay"
      :read="props.onReadResource"
      :draw="props.onDrawResource"
      :reveal="props.onRevealResource"
      :scope="props.record.sessionId"
    />

    <OverlayHost
      v-if="overlays.inputsOpen"
      label="Instructions, memory and tools"
      @close="overlays.inputsFor = null"
    >
      <AgentInputPopup
        :session-id="props.record.sessionId"
        :provider="overlays.inputsOpen.provider"
        :who="who"
        :profile="profileItRunsAs(overlays.inputsOpen)"
        :state="control"
        :start-loaded="controlHoldsTheStart(props.record)"
        :instructions="overlays.inputsOpen.instructions"
        :relaunched="props.record.liveFrom !== null"
        :on-read-instruction="props.onReadInstruction"
        :on-reveal-path="revealPath"
        @close="overlays.inputsFor = null"
      />
    </OverlayHost>

    <!-- What one tool answered (462), on the same paper and through the same host as the two above. -->
    <OverlayHost v-if="overlays.answerFor" label="Tool answer" @close="overlays.closeToolAnswer">
      <ToolAnswerViewer
        :name="overlays.answerFor.name"
        :answer="overlays.answerFor.answer"
        :can-ask="canReadToolAnswers || overlays.answerFor.answer !== null"
        :paths="messagePaths"
        :short-form="overlays.answerFor.shortForm"
        :call="overlays.answerFor.call"
        @close="overlays.closeToolAnswer"
      />
    </OverlayHost>

    <!-- What one sub-agent did (112), on the same paper and through the same host. -->
    <OverlayHost
      v-if="overlays.childFor"
      label="What a sub-agent did"
      @close="overlays.readingChild = null"
    >
      <ChildWorkViewer
        :result="overlays.childFor.result"
        :run="
          overlays.childFor.agentId
            ? transcript.subAgentCards.get(overlays.childFor.agentId)?.run
            : undefined
        "
        :label="overlays.childFor.label"
        :agent="overlays.childFor.agentId"
        :on-refresh="refreshChildWork"
        :on-read-state="onReadChildState"
        :on-send="onSendToChild"
        @close="overlays.readingChild = null"
      />
    </OverlayHost>
  </section>
</template>

<style scoped src="./ConversationPane.css"></style>
