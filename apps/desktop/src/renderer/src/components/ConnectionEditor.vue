<script setup lang="ts">
import { computed, ref, useId } from 'vue'
import type { ProviderConnection } from '@brobot2/shared'
import type { ConnectionView } from '../../../shared/connection-views'
import { useClientProviders } from '../client-provider/injection'
import { readableError } from '../lib/session-record'
import OverlayHost from './OverlayHost.vue'
import SheetShell from './SheetShell.vue'

/** The sheet a connection's name and description are changed in. */
const props = defineProps<{
  connection: ConnectionView
  /** What its provider is called. */
  providerName: string
  /** What its kind is called. */
  kindName: string
  /** What its kind calls the address it saved; none where it has none to change. */
  addressLabel?: string
}>()
const emit = defineEmits<{ saved: [changed: ProviderConnection]; close: [] }>()

const client = useClientProviders()
const nameDraft = ref(props.connection.name)
const descriptionDraft = ref(props.connection.description ?? '')
const addressDraft = ref(props.connection.fields?.baseUrl ?? '')
const addressField = useId()
const incomplete = computed(
  () => !nameDraft.value.trim() || (Boolean(props.addressLabel) && !addressDraft.value.trim()),
)
const saving = ref(false)
const saveError = ref<string | null>(null)
const formId = useId()
const nameField = useId()
const descriptionField = useId()

function cancel(): void {
  if (!saving.value) emit('close')
}
async function save(): Promise<void> {
  if (saving.value || incomplete.value) return
  saving.value = true
  saveError.value = null
  const address = addressDraft.value.trim()
  const addressMoved = Boolean(props.addressLabel) && address !== props.connection.fields?.baseUrl
  try {
    const changed = await client.updateProviderConnection({
      provider: props.connection.provider,
      connectionId: props.connection.id,
      name: nameDraft.value.trim(),
      description: descriptionDraft.value.trim() || null,
      ...(addressMoved ? { fields: { baseUrl: address } } : {}),
    })
    emit('saved', changed)
  } catch (error) {
    saveError.value = readableError(error)
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <OverlayHost label="Edit connection" @close="cancel">
    <SheetShell glyph="C" data-cy="connection-editor" @close="cancel">
      <template #header
        ><strong>Edit connection</strong
        ><small>{{ providerName }} · {{ connection.name }}</small></template
      >
      <template #body>
        <form :id="formId" @submit.prevent="save" @keydown.esc.prevent="cancel">
          <label :for="nameField">Name</label>
          <input
            :id="nameField"
            v-model="nameDraft"
            data-cy="connection-name"
            :disabled="saving"
            autocomplete="off"
          />
          <template v-if="addressLabel">
            <label :for="addressField">{{ addressLabel }}</label>
            <input
              :id="addressField"
              v-model="addressDraft"
              data-cy="connection-field-baseUrl"
              :disabled="saving"
              autocomplete="off"
              spellcheck="false"
            />
          </template>
          <label :for="descriptionField">Description</label>
          <textarea
            :id="descriptionField"
            v-model="descriptionDraft"
            data-cy="connection-description"
            :disabled="saving"
            rows="3"
          />
          <p class="note">
            {{ addressLabel ? kindName : `${kindName} · ${connection.host ?? 'Standard address'}` }}
          </p>
          <p v-if="saveError" class="note" role="alert" data-cy="connection-error">
            {{ saveError }}
          </p>
        </form>
      </template>
      <template #actions>
        <button type="button" data-cy="connection-cancel" :disabled="saving" @click="cancel">
          Cancel
        </button>
        <button
          type="submit"
          :form="formId"
          data-cy="connection-save"
          :disabled="saving || incomplete"
        >
          {{ saving ? 'Saving…' : 'Save' }}
        </button>
      </template>
    </SheetShell>
  </OverlayHost>
</template>

<style scoped>
form {
  display: grid;
  gap: var(--space-3);
}
input,
textarea {
  width: 100%;
  box-sizing: border-box;
}
.note {
  margin: var(--space-4) 0 0;
  color: var(--muted);
  font-size: var(--type-caption);
  line-height: var(--leading-normal);
  overflow-wrap: anywhere;
}
</style>
