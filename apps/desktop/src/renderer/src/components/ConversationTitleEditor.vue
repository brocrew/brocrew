<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import {
  CONVERSATION_TITLE_CHARS,
  type ConversationIdentity,
  type ConversationRenameInput,
  type ConversationRenameResult,
} from '../../../shared/conversation-title'
import type { CreatedSession } from '../../../shared/runtime-ipc'
import { readableError } from '../lib/session-record'

const props = defineProps<{
  session: Pick<CreatedSession, 'sessionId' | 'cwd'> | null
  title: string
  compact?: boolean
  task: string | null
  taskTitle: string | null
  identity: ConversationIdentity | null
  openTask?: () => void
  rename?: (input: ConversationRenameInput) => Promise<ConversationRenameResult>
}>()

const conversation = computed(() => props.session?.sessionId)
const renamable = computed(() => (props.rename === undefined ? undefined : conversation.value))
const renaming = ref(false)
const draft = ref('')
const saving = ref(false)
const refused = ref<string | null>(null)
const titleInput = ref<HTMLInputElement | null>(null)
const titlePress = ref<HTMLButtonElement | null>(null)
let edit = 0

function startRenaming(): void {
  draft.value = props.identity?.title ?? props.taskTitle ?? props.title
  refused.value = null
  renaming.value = true
  void nextTick(() => {
    titleInput.value?.focus()
    titleInput.value?.select()
  })
}

function stopRenaming(): void {
  edit += 1
  renaming.value = false
  saving.value = false
  refused.value = null
}

/** The key that ended the renaming carries on from the title, not from the top of the window. */
function backToTheTitle(): void {
  void nextTick(() => {
    const at = document.activeElement
    if (at === null || at === document.body) titlePress.value?.focus()
  })
}

function leaveTheName(): void {
  stopRenaming()
  backToTheTitle()
}

function stopRenamingUnlessSaving(): void {
  if (!saving.value) stopRenaming()
}

async function save(): Promise<void> {
  const id = renamable.value
  if (id === undefined || props.rename === undefined || saving.value) return
  const currentEdit = edit
  saving.value = true
  refused.value = null
  try {
    const result = await props.rename({ conversation: id, title: draft.value })
    if (currentEdit !== edit) return
    if (result.ok) leaveTheName()
    else refused.value = result.reason
  } catch (cause) {
    if (currentEdit === edit) refused.value = readableError(cause)
  } finally {
    if (currentEdit === edit) {
      saving.value = false
      void nextTick(() => titleInput.value?.focus())
    }
  }
}

watch(renamable, stopRenaming, { flush: 'sync' })
</script>

<template>
  <div
    class="header-title"
    :class="{ compact: props.compact, single: !props.compact && !renaming }"
  >
    <h1
      :title="
        !props.compact
          ? [title, props.session?.cwd].filter(Boolean).join(' · ')
          : props.session?.cwd
      "
      :aria-label="renamable && !renaming ? title : undefined"
      data-cy="conversation-title"
    >
      <template v-if="renamable && renaming">
        <input
          ref="titleInput"
          v-model="draft"
          class="title-input"
          data-cy="conversation-title-input"
          :maxlength="CONVERSATION_TITLE_CHARS"
          :disabled="saving"
          aria-label="Conversation title"
          aria-describedby="conversation-title-help"
          @keydown.enter.prevent="save"
          @keydown.esc.stop.prevent="leaveTheName"
          @blur="stopRenamingUnlessSaving"
        />
      </template>
      <button
        v-else-if="renamable"
        ref="titlePress"
        type="button"
        class="title-press"
        data-cy="conversation-title-rename"
        :aria-label="`Rename ${title}`"
        @click="startRenaming"
      >
        <span class="title-words">{{ title }}</span
        ><span class="title-edit-mark" aria-hidden="true"></span>
      </button>
      <template v-else>{{ title }}</template>
    </h1>
    <small v-if="!props.compact && (identity || (renaming && task))" class="title-detail">
      <span v-if="identity" class="title-address">
        <span v-if="identity.author?.kind === 'person'" class="gives-way named"
          ><span>Named by you · </span></span
        >
        <span class="title-called" data-cy="conversation-address"
          ><span class="gives-way"><span data-cy="conversation-word">Conversation </span></span
          ><span
            class="title-number"
            :title="`Conversation ${identity.address}`"
            data-cy="conversation-number"
            >{{ identity.address }}</span
          ></span
        >
      </span>
      <span v-if="task" class="gives-way work">
        <span class="title-work">
          <template v-if="identity"> · </template>
          <button
            v-if="props.openTask"
            class="title-task"
            type="button"
            data-cy="conversation-linked-task"
            @click="props.openTask"
          >
            Task {{ task }}
          </button>
          <span v-else data-cy="conversation-linked-task">Task {{ task }}</span>
        </span>
      </span>
    </small>
    <small v-if="renaming" id="conversation-title-help" class="title-detail title-help">
      Name it after the job. Renaming keeps its address.
    </small>
    <small
      v-if="renaming && refused"
      class="title-refused"
      role="alert"
      data-cy="conversation-title-refused"
      :title="refused"
      >{{ refused }}</small
    >
  </div>
</template>

<style scoped>
.header-title {
  display: flex;
  min-width: 0;
  flex-wrap: wrap;
  align-items: baseline;
  column-gap: var(--space-6);
  grid-column: 1 / 3;
  grid-row: 1;
}

h1 {
  overflow: visible;
  min-width: 0;
  max-width: 100%;
  margin: 0;
  color: var(--text);
  font-family: var(--font-display);
  font-size: var(--type-title);
  font-style: var(--font-style-display, normal);
  font-weight: var(--fw-display, var(--fw-heavy));
  letter-spacing: var(--tracking-display, var(--tracking-tight));
  line-height: var(--leading-tight);
  white-space: normal;
  overflow-wrap: anywhere;
}

/* Editing still needs its own help and error lines. */
.header-title.single {
  --gap: var(--space-6);

  flex-wrap: nowrap;
}

.single h1,
.single .title-press {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* On the one line, the conversation's number always stays. What gives way first is the task, then
   who named it, then the word before the number, then a long state, and the title last. */
.single :is(.title-detail, .title-address, .title-called) {
  display: contents;
}

.single h1:has(+ .title-detail) {
  margin-right: var(--space-4);
}

.single .title-number {
  flex: none;
  margin-left: calc(0.3em - var(--gap));
  white-space: nowrap;
}

/* Stands whole or not at all: without room it wraps out of sight, and the space before it goes with
   it, so the row's gap is taken back here. */
.single .gives-way {
  display: flex;
  min-width: 0;
  max-height: 1lh;
  align-items: baseline;
  flex: 0 1e12 auto;
  flex-wrap: wrap;
  margin-left: calc(-1 * var(--gap));
  overflow: clip;
  white-space: nowrap;
}

.single .gives-way::before {
  width: 0;
  content: '\200b';
}

.single .gives-way > span {
  margin-left: 0.3em;
}

.single .gives-way.named {
  flex-shrink: 1e18;
}

.single .gives-way.work {
  flex-shrink: 1e24;
}

/* The task may also be cut, down to its first words. */
.single .title-work {
  display: flex;
  min-width: 0;
  max-width: max-content;
  align-items: baseline;
  flex: 1 1 5em;
  gap: 0.3em;
}

.single .title-work > * {
  min-width: 0;
  max-width: none;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* Reached with the keyboard, the task is in view. The name gives way for it first, and only then is
   the task cut, so it doesn't run on under the header's buttons. */
.single .gives-way.work:has(:focus-visible) {
  flex-shrink: 1;
  flex-wrap: nowrap;
}

.single:has(.gives-way.work :focus-visible) h1 {
  flex-shrink: 1e6;
}

.header-title.compact h1 {
  color: inherit;
  display: -webkit-box;
  overflow: hidden;
  font-size: var(--type-reading);
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}

.title-press {
  display: block;
  overflow: visible;
  max-width: 100%;
  padding: 0;
  border: 0;
  background: none;
  color: inherit;
  cursor: pointer;
  letter-spacing: inherit;
  text-align: left;
  white-space: normal;
  overflow-wrap: anywhere;
  font: inherit;
}

.title-edit-mark::before {
  margin-inline-start: var(--space-4);
  color: var(--muted);
  content: '✎';
  font-size: var(--type-caption);
}

@media (min-width: 800px) {
  /* The name, its number and task, and the state after them share the header's one line. */
  .header-title.single {
    --gap: var(--space-4);

    display: contents;
  }

  .single .title-press {
    display: flex;
    align-items: baseline;
  }

  .single .title-words {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .single .title-edit-mark {
    flex: none;
  }
}

.title-press:focus-visible,
.title-task:focus-visible,
.title-input:focus {
  outline-offset: calc(-1 * var(--focus-ring-width));
}

.title-input {
  width: 28ch;
  max-width: 100%;
  padding: 0 var(--space-3);
  letter-spacing: inherit;
}

.title-detail {
  display: block;
  min-width: 0;
  max-width: 100%;
  color: var(--muted);
  font-size: var(--type-caption);
  overflow-wrap: anywhere;
}

.title-task {
  max-width: 100%;
  padding: 0;
  border: 0;
  background: none;
  color: var(--accent-text);
  cursor: pointer;
  font: inherit;
  overflow-wrap: anywhere;
  text-align: start;
  text-decoration: underline;
}

.title-help,
.title-refused {
  flex-basis: 100%;
}

.title-refused {
  display: block;
  overflow: hidden;
  margin-top: var(--space-1);
  color: var(--danger-text);
  font-size: var(--type-caption);
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
