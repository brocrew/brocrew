<script setup lang="ts">
import type { useProviderKey } from '../composables/useProviderKey'
import CardSection from './CardSection.vue'
import ErrorDetails from './ErrorDetails.vue'

/** An API-key connection's controls: the saved key, or the field to paste one. */
const props = defineProps<{
  open: boolean
  bodyId: string
  name: string
  /** The card's saved-key state and actions, which its setup and sign-in read too. */
  apiKey: ReturnType<typeof useProviderKey>
}>()

const {
  cancelKeyEdit,
  checkKey,
  checkSpends,
  keyBusy,
  keyChecking,
  keyDraft,
  keyEditing,
  keyHasFocus,
  keyInUseSays,
  keyRefusedSays,
  keySaid,
  keyStatus,
  removeKey,
  saveKey,
} = props.apiKey

const emit = defineEmits<{ toggle: [] }>()

/** Focus leaving the controls for something outside them ends the keep. */
function focusLeft(event: FocusEvent, part: HTMLElement | null): void {
  if (!(event.relatedTarget instanceof Node) || !part?.contains(event.relatedTarget))
    keyHasFocus.value = false
}
</script>

<template>
  <CardSection
    class="provider-part connection-details"
    data-cy="provider-key"
    :data-open="open"
    heading
    accent
    icon="#i-lock"
    :open="open"
    :body-id="bodyId"
    @toggle="emit('toggle')"
    @focusin="keyHasFocus = true"
    @focusout="(event: FocusEvent) => focusLeft(event, event.currentTarget as HTMLElement | null)"
  >
    <template #title>API key</template>
    <div class="part-body">
      <p v-if="keyStatus === null" class="line quiet">Reading…</p>
      <template v-else-if="keyStatus.set && !keyEditing">
        <p v-if="!keyStatus.inUse" class="line warn" data-cy="provider-key-in-use">
          {{ keyInUseSays }}
        </p>
        <div
          class="key-remedy"
          :class="{ 'bb-notice bb-notice--waiting': keyRefusedSays !== null }"
        >
          <p v-if="keyRefusedSays !== null" class="line warn" data-cy="provider-key-refused">
            {{ keyRefusedSays }}
          </p>
          <div class="actions">
            <button
              type="button"
              data-cy="provider-key-check"
              :disabled="keyBusy"
              @click="checkKey"
            >
              {{ keyChecking ? 'Checking…' : 'Check key' }}
            </button>
            <button
              type="button"
              data-cy="provider-key-replace"
              :disabled="keyBusy"
              @click="keyEditing = true"
            >
              Replace
            </button>
            <button
              type="button"
              class="danger"
              data-cy="provider-key-remove"
              :disabled="keyBusy"
              @click="removeKey"
            >
              Remove
            </button>
          </div>
          <p class="line quiet" data-cy="provider-key-check-sends">{{ checkSpends }}</p>
        </div>
      </template>
      <template v-else>
        <form class="key-form" @submit.prevent="saveKey">
          <input
            v-model="keyDraft"
            type="password"
            autocomplete="new-password"
            :disabled="keyBusy"
            spellcheck="false"
            data-cy="provider-key-input"
            :aria-label="`${name} API key`"
            :placeholder="`Paste your ${name} API key`"
          />
          <button type="submit" :disabled="keyBusy || keyDraft.trim() === ''">
            {{ keyBusy ? 'Saving…' : 'Save key' }}
          </button>
          <button v-if="keyEditing" type="button" @click="cancelKeyEdit">Cancel</button>
        </form>
      </template>
      <p
        v-if="keySaid"
        class="line"
        :class="{ warn: keySaid.tone === 'warn' }"
        data-cy="provider-key-said"
        role="status"
      >
        {{ keySaid.summary ?? keySaid.text }}
      </p>
      <ErrorDetails
        v-if="keySaid?.summary && keySaid.summary !== keySaid.text"
        :detail="keySaid.text"
      />
    </div>
  </CardSection>
</template>

<style scoped src="./ProviderCard.css"></style>
