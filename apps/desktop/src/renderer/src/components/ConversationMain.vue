<script setup lang="ts">
/**
 * The conversation stays mounted across tabs so its scroll and draft survive.
 * The Graph tab shows its top-level tree with the current conversation outlined.
 * A file count in the Graph opens the files attached to that work, in the Graph's place.
 * The Files tab lists the documents agents showed the person, of the whole workspace.
 * The Waiting on you tab draws what its slot is given, and its count beside the tab's name.
 */
import { computed, ref, useId, watch } from 'vue'
import { filesPerPiece, rootFilesOf, type FilesRead } from '../lib/files-kept'
import type { ForestView } from '../lib/the-forest'
import { conversationForest } from '../lib/conversation-forest'
import { moveHorizontalTab } from '../lib/tab-stops'
import TeamForest from './TeamForest.vue'
import ForestWindows from './ForestWindows.vue'
import type { ForestCounts, ForestWindow } from '../../../shared/the-whole-forest'
import DocumentsList from './DocumentsList.vue'
import FilesLibrary, { type ConversationFolder } from './FilesLibrary.vue'
import { useFilesLibrary } from '../composables/useFilesLibrary'
import { useMainTab, type MainTab } from '../composables/useMainTab'

const props = defineProps<{
  conversation: string
  conversationOnly?: boolean
  /** The forest is read only by the graph or a file's link to its holder. */
  forest: ForestView | null | (() => ForestView | null)
  forestPending?: boolean
  forestError?: string | null
  /** The graph's time window and each window's count; the Team page's filter, over one tree. */
  forestWindow?: ForestWindow
  forestCounts?: ForestCounts | null
  /** Legacy per-piece counts for the Graph; absent or null means unread. */
  files?: FilesRead | null
  /** ⚑ `true` where a reader can open a file, so the Files tab's lines are presses. */
  canOpenDocument?: boolean
  /** This conversation's folder, where this computer can show it. */
  folder?: ConversationFolder | null
  /** How many cards the Waiting on you tab holds; absent, the tab shows no count. */
  waitingCount?: number
}>()

const emit = defineEmits<{
  refreshForest: []
  forestWindow: [window: ForestWindow]
  /** ⚑ **UI-006 · a node, pressed** — select that agent. The pane owns the selection's door. */
  select: [conversation: string]
}>()

const savedTab = useMainTab()
const tab = computed({
  get: () => (props.conversationOnly ? 'conversation' : savedTab.value),
  set: (value: MainTab) => {
    savedTab.value = value
  },
})
const library = useFilesLibrary()
const forest = computed(() => (typeof props.forest === 'function' ? props.forest() : props.forest))
const graphView = computed(() => conversationForest(forest.value, props.conversation))
/** A different tree gets a fresh viewport; a stand-in keeps its predecessor's tree key. */
const graphTree = computed<string | undefined>((previous) => {
  const root =
    graphView.value?.reading?.reading.root ??
    graphView.value?.rows.find((row) => row.kind === 'a-conversation')?.conversation
  return root && previous && (forest.value?.placeOf?.get(previous) ?? previous) === root
    ? previous
    : root
})

/**
 * ⚑ **Back to the conversation** — for a press elsewhere that shows a row in it. `true` when the
 * tab had to change, so the caller knows the row is not drawn until the next frame.
 */
function showConversation(): boolean {
  if (tab.value === 'conversation') return false
  tab.value = 'conversation'
  return true
}
defineExpose({ showConversation, tab })

const TABS: readonly { id: MainTab; label: string; icon: string }[] = [
  { id: 'conversation', label: 'Conversation', icon: '#i-chat' },
  { id: 'graph', label: 'Graph', icon: '#i-graph' },
  { id: 'files', label: 'Files', icon: '#i-file' },
  { id: 'waiting', label: 'Waiting on you', icon: '#i-bang' },
]
const id = useId()

/** ⚑ **UI-002 · each piece's file count, for the Graph tab** — none before the tree has been read. */
const fileCounts = computed(() => (props.files ? filesPerPiece(props.files.files) : undefined))
/** ⚑ …and the files on this conversation's own root, which is never a task line. */
const rootFiles = computed(() =>
  props.files ? rootFilesOf(props.conversation, props.files.files) : null,
)

/** The attached files stand in the Graph's place until the person goes back or picks another conversation. */
const attachments = ref(false)
watch(
  () => props.conversation,
  () => (attachments.value = false),
)

function choose(one: MainTab): void {
  if (one === 'graph' && tab.value === 'graph') attachments.value = false
  tab.value = one
}

/** A count in the Graph opens the attached files at that exact task. */
function showFiles(piece: string): void {
  const file = props.files?.files.find((one) => one.piece === piece)
  library?.graphTask(piece, file?.label, file?.pieceTitle ?? null)
  attachments.value = true
}
</script>

<template>
  <div class="conversation-main">
    <div
      v-if="!props.conversationOnly"
      class="main-tabs"
      role="tablist"
      aria-label="What the main panel shows"
      data-cy="main-tabs"
    >
      <button
        v-for="(one, index) in TABS"
        :key="one.id"
        :id="`${id}-tab-${one.id}`"
        class="main-tab"
        :class="{ on: tab === one.id }"
        type="button"
        role="tab"
        :aria-selected="tab === one.id"
        :aria-controls="`${id}-panel-${one.id}`"
        :tabindex="tab === one.id ? 0 : -1"
        :data-cy="`main-tab-${one.id}`"
        @click="choose(one.id)"
        @keydown="moveHorizontalTab($event, index)"
      >
        <svg class="icon" aria-hidden="true"><use :href="one.icon" /></svg>
        {{ one.label }}
        <span
          v-if="one.id === 'waiting' && props.waitingCount !== undefined"
          class="count"
          data-cy="main-tab-waiting-count"
          >({{ props.waitingCount }})</span
        >
      </button>
    </div>
    <div
      v-show="tab === 'conversation'"
      :id="`${id}-panel-conversation`"
      :role="props.conversationOnly ? undefined : 'tabpanel'"
      :aria-labelledby="props.conversationOnly ? undefined : `${id}-tab-conversation`"
      class="main-conversation"
      data-cy="main-conversation"
    >
      <slot />
    </div>
    <div
      :style="{ display: tab === 'graph' ? undefined : 'none' }"
      :id="`${id}-panel-graph`"
      role="tabpanel"
      :aria-labelledby="`${id}-tab-graph`"
      class="main-graph"
      :class="{ attached: attachments }"
      :data-cy="tab === 'graph' ? 'conversation-graph' : undefined"
    >
      <TeamForest
        v-if="tab === 'graph'"
        v-show="!attachments"
        :key="graphTree"
        :view="graphView"
        :pending="props.forestPending"
        :error="props.forestError"
        @retry="emit('refreshForest')"
        :current="props.conversation"
        :file-counts="fileCounts"
        :root-files="rootFiles"
        @press="(row) => emit('select', row.conversation)"
        @files="showFiles"
      >
        <template #filters>
          <ForestWindows
            :window="props.forestWindow ?? 'day'"
            :counts="props.forestCounts ?? null"
            @choose="emit('forestWindow', $event)"
          />
        </template>
      </TeamForest>
      <template v-if="attachments">
        <div class="attachments-head">
          <button
            type="button"
            class="bb-button"
            data-cy="attachments-back"
            @click="attachments = false"
          >
            Back to Graph
          </button>
          <strong>Attachments</strong>
        </div>
        <FilesLibrary
          :can-open="props.canOpenDocument ?? false"
          :active="tab === 'graph'"
          :folder="props.folder"
        />
      </template>
    </div>
    <div
      v-show="tab === 'files'"
      :id="`${id}-panel-files`"
      role="tabpanel"
      :aria-labelledby="`${id}-tab-files`"
      class="main-files"
      data-cy="conversation-files"
    >
      <DocumentsList :active="tab === 'files'" />
    </div>
    <div
      v-show="tab === 'waiting'"
      :id="`${id}-panel-waiting`"
      role="tabpanel"
      :aria-labelledby="`${id}-tab-waiting`"
      class="main-waiting"
      data-cy="conversation-waiting"
    >
      <slot v-if="tab === 'waiting'" name="waiting" />
    </div>
  </div>
</template>

<style scoped>
.conversation-main {
  display: flex;
  min-width: 0;
  min-height: 0;
  flex-direction: column;
}

.main-tabs {
  display: flex;
  flex: 0 0 auto;
  padding: 0 var(--space-12);
  border-bottom: var(--border-width) solid var(--line);
  gap: var(--space-6);
  background: var(--panel);
}

.main-tab {
  display: inline-flex;
  align-items: center;
  padding: var(--space-6) var(--space-2);
  border: 0;
  border-bottom: var(--border-accent-width) solid transparent;
  margin-bottom: -1px;
  background: none;
  color: var(--muted);
  cursor: pointer;
  font: inherit;
  font-size: var(--type-small);
  font-weight: var(--fw-semibold);
  gap: var(--space-3);
}

.main-tab .icon {
  width: var(--icon);
  height: var(--icon);
}

.main-tab:hover {
  color: var(--text-soft);
}

.main-tab.on {
  border-bottom-color: var(--accent);
  color: var(--accent-text);
}

.main-tab .count {
  color: var(--muted);
  font-weight: var(--fw-normal);
}

.main-graph,
.main-files {
  display: flex;
  min-height: 0;
  flex: 1;
  flex-direction: column;
  padding: var(--space-6) var(--space-11) var(--space-6);
}

/* The list runs to the window's edge. */
.main-files {
  padding-bottom: 0;
}

.attachments-head {
  display: flex;
  flex: none;
  align-items: center;
  padding-inline: var(--space-6);
  gap: var(--space-6);
}

.main-waiting {
  display: flex;
  min-height: 0;
  flex: 1;
  flex-direction: column;
}

.main-conversation {
  position: relative;
  display: flex;
  min-width: 0;
  min-height: 0;
  flex: 1;
  flex-direction: column;
}

@media (max-width: 650px) {
  .main-graph.attached,
  .main-files {
    padding: 0;
  }
}
@media (min-width: 800px) {
  .main-files,
  .main-graph.attached {
    container-type: inline-size;
    padding: 0;
  }
  .attachments-head {
    padding: var(--space-6) var(--space-8) 0;
  }
  @container (width > 650px) {
    .main-files > .documents-list {
      padding: var(--space-6) var(--space-11) 0;
    }
    .main-graph > .files-library {
      padding: 0 var(--space-11) var(--space-6);
    }
    .attachments-head {
      padding-inline: calc(var(--space-11) + var(--space-8));
    }
  }
}
</style>
