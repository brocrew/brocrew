<script setup lang="ts">
import { onMounted, ref, useId, useTemplateRef } from 'vue'
import ErrorDetails from './ErrorDetails.vue'
import OverlayHost from './OverlayHost.vue'
import SheetShell from './SheetShell.vue'

/** The sheet a key is typed into: for a new connection, with its name, or to replace one. */
const props = defineProps<{
  title: string
  subtitle: string
  /** What this provider is called, for the key field's own words. */
  name: string
  /** Offered for a new connection; a replaced key keeps the name it has. */
  suggestedName?: string
  /** What checking the key sends, said before it is pressed. */
  checkSpends?: string
  busy: boolean
  /** Why the key wasn't saved. */
  said: { readonly text: string; readonly summary?: string } | null
}>()
const emit = defineEmits<{ save: [input: { name: string; key: string }]; close: [] }>()

const formId = useId()
const nameField = useId()
const keyField = useId()
const nameDraft = ref(props.suggestedName ?? '')
const keyDraft = ref('')

// The key is what a person came to type; after the dialog layer has taken its own focus.
const keyInput = useTemplateRef<HTMLInputElement>('keyInput')
onMounted(() => setTimeout(() => keyInput.value?.focus(), 0))

/** The key leaves the field as it is sent. */
function save(): void {
  const key = keyDraft.value.trim()
  const name = nameDraft.value.trim()
  if (props.busy || key === '' || (props.suggestedName !== undefined && name === '')) return
  keyDraft.value = ''
  emit('save', { name, key })
}
function close(): void {
  if (props.busy) return
  keyDraft.value = ''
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
          <label :for="keyField">API key</label>
          <input
            :id="keyField"
            ref="keyInput"
            v-model="keyDraft"
            class="bb-input"
            type="password"
            autocomplete="new-password"
            spellcheck="false"
            data-cy="provider-key-input"
            :aria-label="`${name} API key`"
            :placeholder="`Paste your ${name} API key`"
            :disabled="busy"
          />
          <p>Only this connection uses this key.</p>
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
          :disabled="busy || !keyDraft.trim() || (suggestedName !== undefined && !nameDraft.trim())"
        >
          {{ busy ? 'Saving…' : 'Save and check' }}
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
