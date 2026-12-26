<script setup lang="ts">
import { computed, onMounted, reactive, ref, useId, useTemplateRef } from 'vue'
import type { KindField } from '../../../shared/connection-views'
import ErrorDetails from './ErrorDetails.vue'
import OverlayHost from './OverlayHost.vue'
import SheetShell from './SheetShell.vue'

/** The key a replaced key is typed into, the one field a key connection has. */
const KEY_FIELD: KindField = { name: 'key', label: 'API key', secret: true }

/**
 * The sheet a connection's fields are typed into, as its kind names them: a new connection, with
 * its name, or a key that replaces one.
 */
const props = defineProps<{
  title: string
  subtitle: string
  /** What this provider is called, for a key field's own words. */
  name: string
  /** The kind's fields; a key alone when left out. */
  fields?: readonly KindField[]
  /** The kind's line under the form. */
  note?: string
  /** A link drawn after the note. */
  help?: { readonly label: string; readonly url: string }
  /** Offered for a new connection; a replaced key keeps the name it has. */
  suggestedName?: string
  /** What checking the key sends, said before it is pressed. */
  checkSpends?: string
  busy: boolean
  /** Why it wasn't saved. */
  said: { readonly text: string; readonly summary?: string } | null
}>()
const emit = defineEmits<{
  save: [input: { name: string; values: Record<string, string> }]
  close: []
}>()

const shown = computed(() => props.fields ?? [KEY_FIELD])
/** The note's parts; what it puts in backticks is a command, drawn as code. */
const noteParts = computed(() => (props.note ?? '').split('`'))
const takesAKey = computed(() => shown.value.some((field) => field.secret))
const formId = useId()
const nameField = useId()
const fieldId = useId()
const nameDraft = ref(props.suggestedName ?? '')
const drafts = reactive<Record<string, string>>(
  Object.fromEntries(shown.value.map((field) => [field.name, field.initial ?? ''])),
)
const filled = computed(
  () =>
    shown.value.every((field) => drafts[field.name]?.trim()) &&
    (props.suggestedName === undefined || nameDraft.value.trim() !== ''),
)

// The kind's own field is what a person came to type; after the dialog layer has taken its focus.
const fieldInputs = useTemplateRef<HTMLInputElement[]>('fieldInput')
onMounted(() => setTimeout(() => fieldInputs.value?.[0]?.focus(), 0))

function save(): void {
  if (props.busy || !filled.value) return
  const values = Object.fromEntries(
    shown.value.map((field) => [field.name, (drafts[field.name] ?? '').trim()]),
  )
  emit('save', { name: nameDraft.value.trim(), values })
}
function close(): void {
  if (props.busy) return
  emit('close')
}
</script>

<template>
  <OverlayHost :label="title" @close="close">
    <SheetShell glyph="+" data-cy="connection-key-sheet" @close="close">
      <template #header
        ><strong>{{ title }}</strong
        ><small>{{ subtitle }}</small></template
      >
      <template #body>
        <form :id="formId" class="key-sheet" @submit.prevent="save">
          <template v-if="suggestedName !== undefined">
            <label :for="nameField">Name</label>
            <input
              :id="nameField"
              v-model="nameDraft"
              class="bb-input"
              data-cy="connection-new-name"
              autocomplete="off"
              :disabled="busy"
            />
          </template>
          <template v-for="(field, at) in shown" :key="field.name">
            <label :for="`${fieldId}-${at}`">{{ field.label }}</label>
            <input
              v-if="field.secret"
              :id="`${fieldId}-${at}`"
              ref="fieldInput"
              v-model="drafts[field.name]"
              class="bb-input"
              type="password"
              autocomplete="new-password"
              spellcheck="false"
              data-cy="provider-key-input"
              :aria-label="`${name} ${field.label}`"
              :placeholder="field.placeholder ?? `Paste your ${name} ${field.label}`"
              :disabled="busy"
            />
            <input
              v-else
              :id="`${fieldId}-${at}`"
              ref="fieldInput"
              v-model="drafts[field.name]"
              class="bb-input"
              autocomplete="off"
              spellcheck="false"
              :data-cy="`connection-field-${field.name}`"
              :placeholder="field.placeholder"
              :list="field.suggestions ? `${fieldId}-${at}-offered` : undefined"
              :disabled="busy"
            />
            <datalist v-if="field.suggestions" :id="`${fieldId}-${at}-offered`">
              <option v-for="one in field.suggestions" :key="one" :value="one" />
            </datalist>
          </template>
          <p v-if="note" data-cy="connection-sheet-note">
            <template v-for="(part, at) in noteParts" :key="at">
              <code v-if="at % 2 === 1">{{ part }}</code>
              <template v-else>{{ part }}</template>
            </template>
            <template v-if="help">
              ·
              <a :href="help.url" target="_blank" rel="noopener" data-cy="connection-sheet-help">{{
                help.label
              }}</a>
            </template>
          </p>
          <p v-else-if="takesAKey">Only this connection uses this key.</p>
          <p v-if="checkSpends">{{ checkSpends }}</p>
          <p v-if="said" class="warn" role="alert" data-cy="connection-key-said">
            {{ said.summary ?? said.text }}
          </p>
          <ErrorDetails v-if="said?.summary && said.summary !== said.text" :detail="said.text" />
        </form>
      </template>
      <template #actions>
        <button type="button" class="bb-button" :disabled="busy" @click="close">Cancel</button>
        <button
          type="submit"
          class="bb-button bb-button--primary"
          data-cy="connection-key-save"
          :form="formId"
          :disabled="busy || !filled"
        >
          {{ busy ? 'Saving…' : takesAKey ? 'Save and check' : 'Save' }}
        </button>
      </template>
    </SheetShell>
  </OverlayHost>
</template>

<style scoped>
.key-sheet {
  display: grid;
  gap: var(--space-3);
}
input {
  width: 100%;
  box-sizing: border-box;
}
label {
  margin-top: var(--space-3);
  font-size: var(--type-small);
}
p {
  margin: var(--space-3) 0 0;
  color: var(--muted);
  font-size: var(--type-small);
}
p.warn {
  color: var(--waiting);
}
</style>
