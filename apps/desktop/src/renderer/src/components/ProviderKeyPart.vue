<script setup lang="ts">
import { computed } from 'vue'
import type { ConnectionKindView } from '../../../shared/connection-views'
import { useFocusKept } from '../composables/useFocusKept'
import type { useProviderKey } from '../composables/useProviderKey'
import ErrorDetails from './ErrorDetails.vue'
import ConnectionSheet from './ConnectionSheet.vue'

/** A key connection's actions: check, replace and remove, and what is said of its key. */
const props = defineProps<{
  name: string
  /** What the connection is called, under the replace sheet's title. */
  connectionName: string
  /** The connection's saved-key state and actions. */
  apiKey: ReturnType<typeof useProviderKey>
  /** The connection's kind, whose key field a replacement is typed into. */
  kind?: ConnectionKindView
}>()
const keyFields = computed(() => props.kind?.fields.filter((field) => field.secret))

const {
  cancelKeyEdit,
  checkKey,
  checkSpends,
  keyBusy,
  keyChecking,
  keyEditing,
  keyHasFocus,
  keyInUseSays,
  keyRefusedSays,
  keySaid,
  keyStatus,
  removeKey,
  saveAndCheck,
} = props.apiKey
useFocusKept(() => keyBusy.value)

const emit = defineEmits<{ checked: [] }>()
function checkAgain(): void {
  void checkKey()
  emit('checked')
}

/** Focus leaving the controls for something outside them ends the keep. */
function focusLeft(event: FocusEvent, part: HTMLElement | null): void {
  if (!(event.relatedTarget instanceof Node) || !part?.contains(event.relatedTarget))
    keyHasFocus.value = false
}
</script>

<template>
  <section
    class="connection-details"
    data-cy="provider-key"
    @focusin="keyHasFocus = true"
    @focusout="(event: FocusEvent) => focusLeft(event, event.currentTarget as HTMLElement | null)"
  >
    <div class="part-body">
      <p v-if="keyStatus === null" class="line quiet">Reading…</p>
      <p v-if="keyStatus?.set && !keyStatus.inUse" class="line warn" data-cy="provider-key-in-use">
        {{ keyInUseSays }}
      </p>
      <div class="key-remedy" :class="{ 'bb-notice bb-notice--waiting': keyRefusedSays !== null }">
        <p v-if="keyRefusedSays !== null" class="line warn" data-cy="provider-key-refused">
          {{ keyRefusedSays }}
        </p>
        <div class="actions">
          <button
            type="button"
            data-cy="provider-key-check"
            :disabled="keyBusy || !keyStatus?.set"
            @click="checkAgain"
          >
            {{ keyChecking ? 'Checking…' : 'Check again' }}
          </button>
          <button
            type="button"
            data-cy="provider-key-replace"
            :disabled="keyBusy || keyStatus === null"
            @click="keyEditing = true"
          >
            Replace key
          </button>
          <slot />
          <button
            type="button"
            class="danger last"
            data-cy="provider-key-remove"
            :disabled="keyBusy"
            @click="removeKey"
          >
            Remove
          </button>
        </div>
        <p v-if="keyStatus?.set" class="line quiet" data-cy="provider-key-check-sends">
          {{ checkSpends }}
        </p>
      </div>
      <p
        v-if="keySaid && !keyEditing"
        class="line"
        :class="{ warn: keySaid.tone === 'warn' }"
        data-cy="provider-key-said"
        role="status"
      >
        {{ keySaid.summary ?? keySaid.text }}
      </p>
      <ErrorDetails
        v-if="!keyEditing && keySaid?.summary && keySaid.summary !== keySaid.text"
        :detail="keySaid.text"
      />
    </div>
    <ConnectionSheet
      v-if="keyEditing"
      title="Replace key"
      :subtitle="`${name} · ${connectionName}`"
      :name="name"
      :fields="keyFields"
      :check-spends="checkSpends"
      :busy="keyBusy"
      :said="keySaid?.tone === 'warn' ? keySaid : null"
      @save="({ values }) => saveAndCheck(values[keyFields?.[0]?.name ?? 'key'] ?? '')"
      @close="cancelKeyEdit"
    />
  </section>
</template>

<style scoped src="./ProviderCard.css"></style>
<style scoped>
.actions .last {
  margin-left: auto;
}
</style>
