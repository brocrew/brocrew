<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import type { ConnectionKindView } from '../../../shared/connection-views'
import { useFocusKept } from '../composables/useFocusKept'
import type { useProviderKey } from '../composables/useProviderKey'
import CheckAgainButton from './CheckAgainButton.vue'
import ErrorDetails from './ErrorDetails.vue'
import ConnectionSheet from './ConnectionSheet.vue'

/**
 * A key connection's actions: check, replace and remove, and what is said of its key. What is wrong
 * with it stands under the status, with the two ways out, so that both show without scrolling.
 */
const props = defineProps<{
  /** The provider's and the connection's names, for the replace sheet, which the actions open. */
  name?: string
  connectionName?: string
  /** The connection's saved-key state and actions. */
  apiKey: ReturnType<typeof useProviderKey>
  /** The connection's kind, whose key field a replacement is typed into. */
  kind?: ConnectionKindView
  /** What this one draws: what is wrong with the key, under the status, or the actions. */
  half: 'said' | 'actions'
}>()
const keyFields = computed(() => props.kind?.fields.filter((field) => field.secret))

const {
  cancelKeyEdit,
  checkKey,
  keyAsking,
  keyBusy,
  keyChecking,
  keyEditing,
  keyHasFocus,
  keyInUseSays,
  keyPressed,
  keyRefusedSays,
  keySaid,
  keyStatus,
  keyWrong,
  removeKey,
  saveAndCheck,
} = props.apiKey
const checkSpends = computed(() =>
  props.kind?.checkCostUnsaid ? undefined : props.apiKey.checkSpends.value,
)
useFocusKept(() => keyBusy.value)

/** The ways out are drawn once, beside what is wrong. */
const holdsTheWaysOut = computed(() => keyWrong.value === (props.half === 'said'))
const check = ref<InstanceType<typeof CheckAgainButton> | null>(null)
const replace = ref<HTMLButtonElement | null>(null)
// What was asked is known: the keyboard goes to the pressed button, which also brings the answer
// into view. Also as the part is drawn: the rows can be out of the list just as the answer comes.
watch(
  keyAsking,
  async () => {
    await nextTick()
    const pressed = keyPressed.value
    if (pressed === null || keyAsking.value || keyEditing.value || !holdsTheWaysOut.value) return
    keyPressed.value = null
    if (!(pressed.wrong || keyWrong.value) || document.activeElement !== document.body) return
    const button = pressed.button === 'check' ? check.value?.$el : replace.value
    button?.focus()
  },
  { immediate: true },
)

const emit = defineEmits<{ checked: [] }>()
function checkAgain(): void {
  keyPressed.value = { button: 'check', wrong: keyWrong.value }
  void checkKey()
  emit('checked')
}
function replaceKey(): void {
  keyPressed.value = { button: 'replace', wrong: keyWrong.value }
  keyEditing.value = true
}

/** Focus leaving the controls for something outside them ends the keep. */
function focusLeft(event: FocusEvent, part: HTMLElement | null): void {
  if (!(event.relatedTarget instanceof Node) || !part?.contains(event.relatedTarget))
    keyHasFocus.value = false
}
</script>

<template>
  <section
    v-if="props.half === 'actions' || keyWrong"
    class="connection-details"
    :class="{ said: props.half === 'said' }"
    :data-cy="props.half === 'said' ? 'provider-key-wrong' : 'provider-key'"
    @focusin="keyHasFocus = true"
    @focusout="(event: FocusEvent) => focusLeft(event, event.currentTarget as HTMLElement | null)"
  >
    <div class="part-body">
      <p v-if="props.half === 'actions' && keyStatus === null" class="line quiet">Reading…</p>
      <p
        v-if="props.half === 'said' && keyStatus?.set && !keyStatus.inUse"
        class="line warn"
        data-cy="provider-key-in-use"
      >
        {{ keyInUseSays }}
      </p>
      <div
        class="key-remedy"
        :class="{ 'bb-notice bb-notice--waiting': holdsTheWaysOut && keyRefusedSays !== null }"
      >
        <p
          v-if="holdsTheWaysOut && keyRefusedSays !== null"
          class="line warn"
          data-cy="provider-key-refused"
        >
          {{ keyRefusedSays }}
        </p>
        <div class="actions">
          <CheckAgainButton
            v-if="holdsTheWaysOut"
            ref="check"
            data-cy="provider-key-check"
            :checking="keyChecking"
            :disabled="keyBusy || !keyStatus?.set"
            @check="checkAgain"
          />
          <button
            v-if="holdsTheWaysOut"
            ref="replace"
            type="button"
            data-cy="provider-key-replace"
            :disabled="keyBusy || keyStatus === null"
            @click="replaceKey"
          >
            Replace key
          </button>
          <slot v-if="props.half === 'actions'" />
          <button
            v-if="props.half === 'actions'"
            type="button"
            class="danger last"
            data-cy="provider-key-remove"
            :disabled="keyBusy"
            @click="removeKey"
          >
            Remove
          </button>
        </div>
        <p
          v-if="holdsTheWaysOut && keyStatus?.set && checkSpends"
          class="line quiet"
          data-cy="provider-key-check-sends"
        >
          {{ checkSpends }}
        </p>
      </div>
      <template
        v-if="keySaid && !keyEditing && (keySaid.ofTheKey === true) === (props.half === 'said')"
      >
        <p
          class="line"
          :class="{ warn: keySaid.tone === 'warn' }"
          data-cy="provider-key-said"
          role="status"
        >
          {{ keySaid.summary ?? keySaid.text }}
        </p>
        <ErrorDetails
          v-if="keySaid.summary && keySaid.summary !== keySaid.text"
          :detail="keySaid.text"
        />
      </template>
    </div>
    <ConnectionSheet
      v-if="keyEditing && props.half === 'actions'"
      title="Replace key"
      :subtitle="`${name} · ${connectionName}`"
      :name="name ?? ''"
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
.said {
  margin-bottom: var(--space-4);
}
.said .part-body {
  display: grid;
  gap: var(--space-4);
}
</style>
