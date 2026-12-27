<script setup lang="ts">
import ConversationStarButton from './ConversationStarButton.vue'
import ProviderLabel from './ProviderLabel.vue'
import { computed, ref } from 'vue'
import type {
  AgentIdentity,
  ChildWorkInput,
  ChildSendResult,
  ChildStateResult,
  ChildWorkResult,
  LibraryEntry,
  WorkflowOutputResult,
} from '../../../shared/runtime-ipc'
import { agentName } from '../../../shared/runtime-ipc'
import { describeDerived } from '../lib/derived-state'
import { markReadOnly } from '../lib/transcript'
import { foldWindow, type WindowState } from '../lib/transcript-window'
import { basenameOf } from '../lib/paths'
import { fullTime } from '../lib/clock'
import {
  aSurfaceMayOpenADocument,
  type ResourceDrawer,
  type ResourceReader,
  type ResourceRevealer,
} from '../lib/opening-a-document'
import TranscriptView from './TranscriptView.vue'
import RecordingBehind from './RecordingBehind.vue'
import OverlayHost from './OverlayHost.vue'
import CanonicalDocumentOverlay from './CanonicalDocumentOverlay.vue'
import { provideShownFiles } from '../composables/useShownFiles'
import ChildWorkViewer from './ChildWorkViewer.vue'

/**
 * A recorded conversation: TranscriptView gets no @decide/@respond listener, and markReadOnly
 * settles any request left pending.
 */
const props = defineProps<{
  entry: LibraryEntry
  /**
   * Turns profile ids (other agents on cards, this recording's own profileId) into display names.
   * Without it agentName falls back to the profile label.
   */
  identities?: readonly AgentIdentity[] | null
  history: WindowState

  onLoadOlder?: () => Promise<void>
  onReadWorkflowOutput?: (taskId: string) => Promise<WorkflowOutputResult>
  /**
   * Takes a resource id rather than a session, so a recording can open the resources its reports
   * name.
   */
  onReadResource?: ResourceReader
  onDrawResource?: ResourceDrawer
  onRevealResource?: ResourceRevealer
  onReadChildWork?: (what: ChildWorkInput) => Promise<ChildWorkResult>
  onReadChildState?: (agentId: string) => Promise<ChildStateResult>
  onSendToChild?: (agentId: string, text: string) => Promise<ChildSendResult>
}>()

const readingOutput = ref<{ workflow: string; result: WorkflowOutputResult } | null>(null)

async function openWorkflowOutput(taskId: string, workflow: string): Promise<void> {
  const read = props.onReadWorkflowOutput
  if (!read) return
  readingOutput.value = { workflow, result: await read(taskId) }
}

const documentOverlay = ref<InstanceType<typeof CanonicalDocumentOverlay> | null>(null)
provideShownFiles(props, documentOverlay)

const mayOpenADocument = computed(() => aSurfaceMayOpenADocument(props.onReadResource))

async function openResource(resourceId: string): Promise<void> {
  await documentOverlay.value?.open(resourceId)
}

const readingChild = ref<{ label: string; agentId: string | null; result: ChildWorkResult } | null>(
  null,
)

async function openChildWork(what: ChildWorkInput, label: string): Promise<void> {
  const read = props.onReadChildWork
  if (!read) return
  readingChild.value = {
    label,
    agentId: what.part === 'transcript' ? what.agentId : null,
    result: await read(what),
  }
}

async function refreshChildWork(): Promise<void> {
  const read = props.onReadChildWork
  const open = readingChild.value
  if (!read || !open || open.agentId === null) return
  const result = await read({ part: 'transcript', agentId: open.agentId })
  const still = readingChild.value
  if (!still || still.agentId !== open.agentId) return
  readingChild.value = { ...still, result }
}

const emit = defineEmits<{
  back: []
}>()

/** Null when the entry has no profileId: this app did not run it as a profile. */
const ownAgent = computed((): string | null =>
  props.entry.profileId === undefined
    ? null
    : agentName(props.entry.profileId, props.identities ?? null),
)
const who = computed(() => ownAgent.value ?? props.entry.provider)

const transcript = computed(() => {
  const state = foldWindow(props.history.entries)
  markReadOnly(state, READ_ONLY_NOTE)
  return state
})

const loadOlder = computed(() => (props.history.hasOlder ? props.onLoadOlder : undefined))

const READ_ONLY_NOTE = "Recording only. This question can't be answered here."

const title = computed(() => props.entry.title || basenameOf(props.entry.cwd) || props.entry.cwd)

/** The store gives its own reason; rephrasing it here would explain the same row two ways. */
const why = computed(() => props.entry.unresumableReason)

const readOnlyNote = computed(() =>
  why.value ? why.value.charAt(0).toUpperCase() + why.value.slice(1) : 'Recorded conversation',
)

/** Null unless the derived transcript is stale, rebuilding or failed; nothing renders then. */
const behind = computed(() => describeDerived(props.entry.derived))

const when = computed(() => fullTime(props.entry.updatedAt))
</script>

<template>
  <section
    class="reading-pane bb-conversation-ground"
    data-cy="reading-pane"
    data-read-only="true"
    data-chat-theme="light"
  >
    <header class="reading-header">
      <button type="button" class="back" data-cy="reading-back" @click="emit('back')">
        ← Library
      </button>
      <div class="what">
        <h1 data-cy="reading-title">{{ title }}</h1>
        <span class="meta mono"
          ><ProviderLabel :provider="props.entry.provider" /> · {{ props.entry.cwd }}</span
        >
      </div>
      <span class="when">{{ when }}</span>
      <ConversationStarButton :target="props.entry" :name="title" />
    </header>

    <!-- The claim this whole component exists to make, on its face and not in a tooltip. -->
    <p class="read-only-banner" data-cy="read-only-banner">
      <strong>Read-only.</strong> {{ readOnlyNote }}
    </p>

    <!-- ⚠️ **Read-only is not the same claim as complete** (065, 061 finding 6). The banner above
         says nobody can change this; this one says our reading of it may stop short of the bytes we
         hold. Before the contract existed there was no way to say the second thing, so a reader who
         had been told the first assumed both. Absent when there is nothing to say. -->
    <RecordingBehind
      v-if="behind"
      class="reading-behind"
      :derived="props.entry.derived"
      data-cy="reading-behind"
    />

    <TranscriptView
      :items="transcript.items"
      :who="who"
      :provider="props.entry.provider"
      :own-agent="ownAgent"
      :identities="props.identities ?? null"
      :has-older="props.history.hasOlder"
      :turn-aligned="props.history.turnAligned"
      :load-older="loadOlder"
      :can-open-document="mayOpenADocument"
      data-cy="reading-transcript"
      @open-document="(resourceId) => void openResource(resourceId)"
      @open-workflow-output="openWorkflowOutput"
      @open-child-work="openChildWork"
    />

    <!-- What a workflow wrote, in a recording (108). Same viewer, same rules. -->
    <OverlayHost v-if="readingOutput" label="Workflow output" @close="readingOutput = null">
      <ChildWorkViewer
        :output="readingOutput.result"
        :label="readingOutput.workflow"
        @close="readingOutput = null"
      />
    </OverlayHost>

    <!-- ⚑ **510 · the resource a work report names, in a recording.** Same viewer, same rules —
         and the read is the same query, because it takes no session. ⛔ **640 · one component**,
         with no `scope`: a recording is one conversation for this pane's whole life. -->
    <CanonicalDocumentOverlay
      ref="documentOverlay"
      :read="props.onReadResource"
      :draw="props.onDrawResource"
      :reveal="props.onRevealResource"
    />

    <!-- What a sub-agent did, in a recording (112). Same viewer, same rules. -->
    <OverlayHost v-if="readingChild" label="What a sub-agent did" @close="readingChild = null">
      <ChildWorkViewer
        :result="readingChild.result"
        :label="readingChild.label"
        :agent="readingChild.agentId"
        :on-refresh="refreshChildWork"
        :on-read-state="onReadChildState"
        :on-send="onSendToChild"
        @close="readingChild = null"
      />
    </OverlayHost>

    <!-- An import that produced no conversation is a real outcome and says so here, rather than
         leaving an empty pane that reads like a bug. -->
    <p v-if="props.history.entries.length === 0" class="nothing" data-cy="reading-empty">
      Nothing has been imported for this conversation yet.
    </p>
  </section>
</template>

<style scoped>
.reading-header {
  display: flex;
  align-items: center;
  padding: var(--space-5) var(--space-7);
  border-bottom: var(--border-width) solid var(--line);
  gap: var(--space-5);
}

.back {
  padding: var(--space-2) var(--space-4);
  border: var(--border-width) solid var(--line);
  border-radius: var(--radius-md);
  background: transparent;
  color: var(--muted);
  cursor: pointer;
  font-size: var(--type-small);
}

.back:hover {
  border-color: var(--line-strong);
  color: var(--text-soft);
}

.what {
  display: flex;
  min-width: 0;
  flex-direction: column;
  flex: 1;
  gap: var(--space-1);
}

.what h1 {
  overflow: hidden;
  margin: 0;
  color: var(--text-soft);
  font-size: var(--type-body);
  font-weight: var(--fw-semibold);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.meta {
  overflow: hidden;
  color: var(--faint);
  font-size: var(--type-caption);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.when {
  color: var(--faint);
  font-size: var(--type-caption);
  white-space: nowrap;
}

/* Deliberately loud enough to be unmissable and quiet enough not to look like an error: this is
   the normal state of a recording, not something going wrong. */
.read-only-banner {
  margin: 0;
  padding: var(--space-4) var(--space-7);
  border-bottom: var(--border-width) solid var(--line);
  background: var(--panel-2);
  color: var(--muted);
  font-size: var(--type-small);
}

.read-only-banner strong {
  color: var(--text-soft);
}

.reading-behind {
  margin: var(--space-3) var(--space-7) 0;
}

.nothing {
  margin: 0;
  padding: var(--space-7);
  color: var(--faint);
  font-size: var(--type-small);
  text-align: center;
}
</style>
