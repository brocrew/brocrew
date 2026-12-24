<script setup lang="ts">
import { computed, ref, useId } from 'vue'
import type { ProviderConnection } from '@brobot2/shared'
import type { ConnectionView } from '../../../shared/connection-views'
import { useClientProviders } from '../client-provider/injection'
import { readableError } from '../lib/session-record'
import ErrorDetails from './ErrorDetails.vue'
import TitledSheet from './TitledSheet.vue'

/** The sheet a connection's name and description are changed in. */
const props = defineProps<{
  connection: ConnectionView
  /** What its provider is called. */
  providerName: string
  /** What its kind is called. */
  kindName: string
  /** The address it saved, as its kind calls it; none where it has none to change. */
  address?: { readonly name: string; readonly label: string; readonly value: string }
}>()
const emit = defineEmits<{ saved: [changed: ProviderConnection]; close: [] }>()

const client = useClientProviders()
const nameDraft = ref(props.connection.name)
const descriptionDraft = ref(props.connection.description ?? '')
const addressDraft = ref(props.address?.value ?? '')
const addressField = useId()
const incomplete = computed(
  () => !nameDraft.value.trim() || (props.address !== undefined && !addressDraft.value.trim()),
)
const saving = ref(false)
const saveError = ref<string | null>(null)
/** The new address is a server without this connection's conversations: nothing is saved yet. */
const nothingThere = ref(false)
/** Why the new address could not be asked: nothing is saved. */
const notReached = ref<string | null>(null)
/** An agent is still working on the old server: nothing is saved. */
const agentsWorking = ref(false)
const formId = useId()
const nameField = useId()
const descriptionField = useId()

function cancel(): void {
  if (!saving.value) emit('close')
}
async function save(anyway = false): Promise<void> {
  if (saving.value || incomplete.value) return
  saving.value = true
  saveError.value = null
  notReached.value = null
  agentsWorking.value = false
  const address = addressDraft.value.trim()
  const moved = props.address !== undefined && address !== props.address.value
  try {
    const changed = await client.updateProviderConnection({
      provider: props.connection.provider,
      connectionId: props.connection.id,
      name: nameDraft.value.trim(),
      description: descriptionDraft.value.trim() || null,
      ...(props.address !== undefined && moved
        ? { fields: { [props.address.name]: address } }
        : {}),
      ...(anyway ? { anyway } : {}),
    })
    if (!('notMoved' in changed)) return emit('saved', changed)
    nothingThere.value = changed.notMoved === 'nothing-there'
    agentsWorking.value = changed.notMoved === 'agents-working'
    if (changed.notMoved === 'not-reached') notReached.value = changed.reason
  } catch (error) {
    saveError.value = readableError(error)
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <TitledSheet
    glyph="C"
    title="Edit connection"
    :subtitle="`${providerName} · ${connection.name}`"
    label="Edit connection"
    data-cy="connection-editor"
    @close="cancel"
  >
    <form :id="formId" @submit.prevent="save()" @keydown.esc.prevent="cancel">
      <label :for="nameField">Name</label>
      <input
        :id="nameField"
        v-model="nameDraft"
        data-cy="connection-name"
        :disabled="saving || nothingThere"
        autocomplete="off"
      />
      <template v-if="address">
        <label :for="addressField">{{ address.label }}</label>
        <input
          :id="addressField"
          v-model="addressDraft"
          :data-cy="`connection-field-${address.name}`"
          :disabled="saving || nothingThere"
          autocomplete="off"
          spellcheck="false"
        />
      </template>
      <label :for="descriptionField">Description</label>
      <textarea
        :id="descriptionField"
        v-model="descriptionDraft"
        data-cy="connection-description"
        :disabled="saving || nothingThere"
        rows="3"
      />
      <p class="note">
        {{ address ? kindName : `${kindName} · Standard address` }}
      </p>
      <p v-if="nothingThere" class="note" role="alert" data-cy="connection-nothing-there">
        This server has none of this connection's conversations or memory. If you use it, earlier
        conversations can't go on until you change the address back.
      </p>
      <p v-if="agentsWorking" class="note" role="alert" data-cy="connection-agents-working">
        An agent is still working on the old server. Wait for it, or stop it first.
      </p>
      <template v-if="notReached">
        <p class="note" role="alert" data-cy="connection-not-reached">
          Couldn't reach this server. Nothing was changed.
        </p>
        <ErrorDetails :detail="notReached" />
      </template>
      <p v-if="saveError" class="note" role="alert" data-cy="connection-error">
        {{ saveError }}
      </p>
    </form>
    <template v-if="nothingThere" #actions>
      <button
        type="button"
        data-cy="connection-back"
        :disabled="saving"
        @click="nothingThere = false"
      >
        Back
      </button>
      <button type="button" data-cy="connection-anyway" :disabled="saving" @click="save(true)">
        {{ saving ? 'Saving…' : 'Use it anyway' }}
      </button>
    </template>
    <template v-else #actions>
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
  </TitledSheet>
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
