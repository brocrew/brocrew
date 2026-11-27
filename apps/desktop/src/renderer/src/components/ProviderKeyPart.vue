<script setup lang="ts">
import type { useProviderKey } from '../composables/useProviderKey'
import { fullTime } from '../lib/clock'
import ProviderPartHead from './ProviderPartHead.vue'

/** A provider card's API key part: the saved key, or the field to paste one. */
const props = defineProps<{
  open: boolean
  bodyId: string
  name: string
  /** The card's saved-key state and actions, which its setup and sign-in read too. */
  apiKey: ReturnType<typeof useProviderKey>
}>()

const emit = defineEmits<{ toggle: [] }>()

const {
  cancelKeyEdit,
  checkKey,
  checkSpends,
  keyBusy,
  keyChecking,
  keyDraft,
  keyEditing,
  keyInUseSays,
  keyRefusedSays,
  keySaid,
  keyStatus,
  removeKey,
  saveKey,
} = props.apiKey
</script>

<template>
  <section class="part" data-cy="provider-key" :data-open="open">
    <ProviderPartHead
      icon="#i-lock"
      title="API key"
      :open="open"
      :controls="bodyId"
      @toggle="emit('toggle')"
    />
    <div v-show="open" :id="bodyId" class="part-body">
      <p v-if="keyStatus === null" class="line quiet">Reading…</p>
      <template v-else-if="keyStatus.set && !keyEditing">
        <p class="line" data-cy="provider-key-set">
          A key is set{{ keyStatus.setAt === null ? '' : `, since ${fullTime(keyStatus.setAt)}` }}.
        </p>
        <p class="line" :class="{ warn: !keyStatus.inUse }" data-cy="provider-key-in-use">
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
              {{ keyChecking ? 'Checking…' : 'Check it works' }}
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
        <p v-if="!keyEditing" class="line quiet" data-cy="provider-key-none">
          No API key saved. A saved key overrides sign-in.
        </p>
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
        {{ keySaid.text }}
      </p>
    </div>
  </section>
</template>

<style scoped src="./ProviderCard.css"></style>
