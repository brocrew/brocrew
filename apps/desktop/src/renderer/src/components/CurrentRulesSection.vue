<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { type CurrentRules, type CurrentRulesResult } from '../../../shared/conversation-title'
import { agoWords } from '../lib/clock'
import type { GoalDraft } from '../lib/drafts'
import { readableError } from '../lib/session-record'
import { useMinuteClock } from '../composables/useMinuteClock'
import CardSection from './CardSection.vue'
import { CURRENT_RULES_CHARS } from '../../../shared/text-budgets'

/**
 * A conversation's current rules on its agent card: the text every turn's footer carries, its size
 * against the bound, and who changed it last. Where `save` is handed, the person can edit the text
 * or delete it; each save is one more record, and the newest stands. What the person has typed stays
 * until they save or cancel, whoever writes meanwhile. With no rules and no edit it draws nothing.
 */
const props = defineProps<{
  rules: CurrentRules | null
  save?: (text: string) => Promise<CurrentRulesResult>
  /** Where the typed words are kept while this is not drawn; for this section's whole life. */
  unsaved?: GoalDraft
}>()

const minute = useMinuteClock()
// Held, so a save that ends after the section is gone still clears the words it saved.
const unsaved = props.unsaved
const draft = ref(unsaved?.text ?? '')
const editing = ref(props.save !== undefined && draft.value !== '')
/** The text an edit began with; null for words taken up again. */
let began: string | null = null
const deleting = ref(false)
const busy = ref(false)
const refused = ref<string | null>(null)
const input = ref<HTMLTextAreaElement | null>(null)

const limit = CURRENT_RULES_CHARS.toLocaleString('en-US')
const size = computed(() =>
  (editing.value ? draft.value.trim() : (props.rules?.text ?? '')).length.toLocaleString('en-US'),
)
const changed = computed(
  () =>
    props.rules &&
    `Set by ${props.rules.by === 'person' ? 'you' : 'the agent'} · ${agoWords(props.rules.at, minute.value)}`,
)

function startEditing(): void {
  began = draft.value = props.rules?.text ?? ''
  refused.value = null
  deleting.value = false
  editing.value = true
  void nextTick(() => input.value?.focus())
}

function close(): void {
  editing.value = false
  deleting.value = false
  refused.value = null
}

function stop(): void {
  close()
  unsaved?.keep('')
}

async function send(text: string): Promise<void> {
  if (props.save === undefined || busy.value) return
  busy.value = true
  refused.value = null
  try {
    const result = await props.save(text)
    if (!result.ok) refused.value = result.reason
    // Words typed since, in the section drawn after this one, are not the ones it saved.
    else if (unsaved?.text && unsaved.text !== text) close()
    else stop()
  } catch (cause) {
    refused.value = readableError(cause)
  } finally {
    busy.value = false
  }
}

const typed = (): boolean => editing.value && draft.value !== began
watch(
  draft,
  () => {
    if (editing.value) unsaved?.keep(typed() ? draft.value : '')
  },
  { flush: 'sync' },
)
// Words of the last run may arrive after this is drawn, and a save may end that began before it was.
watch(
  () => unsaved?.text,
  (kept) => {
    if (kept === '' && typed() && draft.value !== '') editing.value = false
    if (!kept || kept === draft.value) return
    began = null
    draft.value = kept
    deleting.value = false
    editing.value = true
  },
)
// Another write, by the agent or another window, closes an edit in which nothing was typed.
watch([() => props.rules?.text, () => props.rules?.at], () => {
  if (!busy.value && !typed()) stop()
})
</script>

<template>
  <CardSection
    v-if="props.rules || editing"
    class="card-rules"
    icon="#i-list"
    accent
    aria-label="Current goal"
    data-cy="card-rules"
  >
    <template #title>
      <span class="rules-heading">Current goal</span>
      <!-- Its spaces stand inside it: between elements on lines of their own none is kept. -->
      <span class="rules-note"><span class="rules-dot"> · </span>sent with every turn </span>
      <span class="rules-size" data-cy="card-rules-size">({{ size }}/{{ limit }})</span>
    </template>
    <template v-if="props.save && !editing && !deleting" #action>
      <button
        type="button"
        class="bb-link rules-link"
        data-cy="card-rules-edit"
        @click="startEditing"
      >
        Edit
      </button>
      <button
        type="button"
        class="bb-link rules-link"
        data-cy="card-rules-delete"
        @click="deleting = true"
      >
        Delete
      </button>
    </template>
    <template v-if="editing">
      <textarea
        ref="input"
        v-model="draft"
        class="bb-input rules-input"
        data-cy="card-rules-input"
        rows="5"
        :maxlength="CURRENT_RULES_CHARS"
        :disabled="busy"
        aria-label="Current goal"
        @keydown.esc.stop.prevent="stop"
      ></textarea>
      <p class="rules-acts">
        <button
          type="button"
          class="bb-button bb-button--primary"
          data-cy="card-rules-save"
          :disabled="busy || draft.trim() === ''"
          @click="send(draft)"
        >
          Save
        </button>
        <button type="button" class="bb-button" :disabled="busy" @click="stop">Cancel</button>
      </p>
    </template>
    <p v-else class="rules-text" data-cy="card-rules-text">{{ props.rules?.text }}</p>
    <div
      v-if="deleting"
      role="alertdialog"
      aria-label="Delete current goal"
      class="rules-acts"
      data-cy="card-rules-delete-confirmation"
      @keydown.esc.stop="stop"
    >
      <span>Delete this goal?</span>
      <button
        type="button"
        class="bb-button"
        data-cy="card-rules-delete-confirm"
        :disabled="busy"
        @click="send('')"
      >
        Delete
      </button>
      <button type="button" class="bb-button" :disabled="busy" @click="stop">Cancel</button>
    </div>
    <p v-if="refused" class="bb-caption rules-refused" role="alert" data-cy="card-rules-refused">
      {{ refused }}
    </p>
    <p v-if="changed" class="bb-caption rules-changed" data-cy="card-rules-changed">
      {{ changed }}
    </p>
  </CardSection>
</template>

<style scoped>
.card-rules {
  margin: 0 var(--space-5) var(--space-5);
}

.rules-size,
.rules-note {
  color: var(--muted);
  font-size: var(--type-caption);
  font-weight: normal;
}
/* The note moves below the goal without copying it or hiding it behind hover. */
@container agent-card (max-width:430px) {
  .card-rules {
    display: grid;
    grid-template-columns: auto auto minmax(0, 1fr) auto;
    align-items: center;
    column-gap: var(--space-3);
  }
  .card-rules :deep(.head),
  .card-rules :deep(.title) {
    display: contents;
  }
  .rules-heading {
    grid-area: 1 / 2;
    white-space: nowrap;
  }
  .rules-size {
    grid-area: 1 / 3;
  }
  .card-rules :deep(.action) {
    grid-area: 1 / 4;
  }
  .rules-text,
  .rules-input,
  .rules-acts,
  .rules-refused {
    grid-column: 1/-1;
  }
  .rules-changed {
    grid-column: 1 / 4;
  }
  .rules-note {
    grid-column: 4;
    justify-self: end;
    order: 1;
  }

  .rules-dot {
    display: none;
  }
}

.rules-link + .rules-link {
  margin-left: var(--space-5);
}

.rules-text {
  margin: 0;
  color: var(--text-soft);
  font-size: var(--type-body);
  line-height: 1.5;
  overflow-wrap: anywhere;
  white-space: pre-line;
}

.rules-input {
  resize: vertical;
  font: inherit;
  line-height: 1.5;
}

.rules-acts {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  margin: 0;
  gap: var(--space-4);
}

.rules-changed,
.rules-refused {
  margin: 0;
}

.rules-refused {
  color: var(--danger-text);
}
</style>
