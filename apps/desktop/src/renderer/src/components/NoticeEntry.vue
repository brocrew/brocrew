<script setup lang="ts">
import { computed } from 'vue'
import { clockTime } from '../../../shared/clock'
import { fullTime } from '../lib/clock'
import { instructionAskedSentence } from '../lib/instruction-asked'
import { useLineFold } from '../lib/line-fold'
import { lostReplySentence } from '../lib/lost-reply'
import { askedToStopSays, stopUnansweredSays } from '../lib/stop-unanswered'
import type { AgentIdentity, Provider } from '../../../shared/runtime-ipc'
import ErrorDetails from './ErrorDetails.vue'
import { toldClause, type NoticeItem, type TranscriptItem } from '../lib/transcript'

/** Session/turn lifecycle and errors, kept visible but out of the way. */
const props = defineProps<{
  item: NoticeItem & Pick<TranscriptItem, 'at'>
  /**
   * 🔴 **667 · the roster, so a lost reply names its parent the way the reply's card does.**
   * ⚑ **712 · and an ask about an identity's rules names both identities** (R41).
   * ⚑ **737 · and who asked a turn to stop** — the ask's notice and the one that says it went
   * unanswered (`734` F-2, `732` F-4).
   * ⚠️ `null`/absent is the roster not having landed, and the parent then reads as its slug; the
   * asker of a stop reads as its category (*an agent*), the rows' own rule.
   */
  identities?: readonly AgentIdentity[] | null
  /**
   * 🔴 **730 · R83 — this conversation's provider**, so a Stop it has not answered names it
   * (*"Codex has not answered the stop…"*). ⚑ Absent where the surface does not know it; the
   * notice then says *the provider*, which is what the fold wrote.
   */
  provider?: Provider | null
  canRecoverSignIn?: boolean
  signInExpired?: boolean
  signInRenewed?: boolean
  recoveringSignIn?: boolean
}>()

defineEmits<{ signIn: []; retrySignIn: [] }>()
const { open, toggle, linePressed } = useLineFold()
const expired = computed(
  () => props.signInExpired || (props.item.signIn?.needsSignIn === true && !props.signInRenewed),
)

/**
 * ⚑ **712 · R41 — an ask about an identity's rules, both identities named** (`instruction-asked.ts`),
 * or the fold's own sentence for every other notice.
 */
const askedOrText = computed(() =>
  props.item.instructionAsked === undefined
    ? stopAskedOrText.value
    : instructionAskedSentence(props.item.instructionAsked, props.identities ?? null),
)
/** ⚑ **737 · who asked a turn to stop, named with the roster** — the fold wrote its category. */
const stopAskedOrText = computed(() =>
  props.item.askedToStop === undefined
    ? props.item.text
    : askedToStopSays(props.item.askedToStop, props.identities ?? null),
)
/** ⚑ **730 · R83 — one function, with the provider** — the fold wrote it with none. */
const stopOrAsked = computed(() =>
  props.item.stopUnanswered === undefined
    ? askedOrText.value
    : stopUnansweredSays(
        props.item.stopUnanswered,
        props.provider ?? null,
        props.identities ?? null,
      ),
)
/** ⚑ **One function, with the roster** — the fold wrote the same function's roster-less answer. */
const said = computed(() =>
  props.item.signIn?.state === 'refused'
    ? expired.value
      ? (props.item.signIn.captions?.expired ?? props.item.text)
      : props.item.signIn.reopening === true
        ? "Couldn't continue with the old sign-in. BroCrew is reopening the conversation."
        : "Couldn't continue with the old sign-in."
    : props.item.lostReply === undefined
      ? stopOrAsked.value
      : lostReplySentence(props.item.lostReply, props.identities ?? null),
)
/** ⚑ **685 · what a refused call was told, off its own receipt** — see `NoticeItem.told`. */
const told = computed(() => toldClause(props.item.told, props.item.toldInPart === true))
</script>

<template>
  <div
    class="notice-entry"
    :class="[
      item.level,
      {
        'line-lane': item.level === 'warn',
        'line-card': item.level === 'warn',
        'line-open': item.level === 'warn' && open,
      },
    ]"
    :data-cy="`notice-${item.level}`"
    :aria-live="item.signIn ? 'polite' : undefined"
    @click="item.level === 'warn' && linePressed($event)"
  >
    <button
      v-if="item.level === 'warn'"
      class="line-toggle"
      type="button"
      :aria-expanded="open"
      :aria-label="open ? 'Collapse warning' : 'Expand warning'"
      @click="toggle"
    >
      <svg class="icon bb-chevron" :class="{ open }" aria-hidden="true">
        <use href="#i-chevron" />
      </svg>
    </button>
    <svg v-if="item.level === 'warn'" class="icon line-icon" aria-hidden="true">
      <use href="#i-clock" />
    </svg>
    <span v-else class="dot"></span>
    <!-- ⚠️ **Not `notice-…`**: `[data-cy^="notice-"]` is how every test counts NOTICES, and a child
         hook under that prefix counted each one twice. -->
    <span
      class="what"
      :class="{
        'providers-words': item.providersWords === true,
        'line-words': item.level === 'warn',
      }"
      data-cy="what-the-notice-says"
      :title="said"
      >{{ said }}<span v-if="told" class="told" data-cy="refusal-told">{{ told }}</span></span
    >
    <button
      v-if="item.signIn?.state === 'refused' && canRecoverSignIn"
      class="sign-in-action"
      type="button"
      data-cy="claude-sign-in-action"
      :disabled="recoveringSignIn"
      @click="expired ? $emit('signIn') : $emit('retrySignIn')"
    >
      {{ expired ? 'Sign in again' : 'Retry with current sign-in' }}
    </button>
    <details v-if="item.signIn" class="sign-in-details" data-cy="claude-sign-in-details">
      <summary>Details</summary>
      <div class="diagnostics">
        <p v-if="item.signIn.state === 'refused'">{{ item.text }}</p>
        <p v-for="(detail, index) in item.signIn.details" :key="index">{{ detail }}</p>
      </div>
    </details>
    <ErrorDetails v-if="item.detail" :detail="item.detail" />
    <span class="time" :class="{ 'line-time': item.level === 'warn' }" :title="fullTime(item.at)">{{
      clockTime(item.at)
    }}</span>
  </div>
</template>

<style scoped src="./summary-notice-presentation.css"></style>
<style scoped>
.notice-entry {
  display: flex;
  align-items: center;
  font-size: var(--type-caption);
  gap: var(--space-4);
}

.notice-entry:not(.warn) {
  max-width: var(--measure-message);
  justify-content: center;
  margin: var(--space-1) auto var(--space-6);
  color: var(--faint);
}

.notice-entry:not(.warn)::before,
.notice-entry:not(.warn)::after {
  flex: 1;
  height: var(--border-width);
  background: linear-gradient(90deg, transparent, var(--line), transparent);
  content: '';
}

.what {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dot {
  width: 5px;
  height: 5px;
  flex: 0 0 auto;
  border-radius: var(--radius-pill);
  background: var(--faint);
}

.notice-entry.warn {
  cursor: pointer;
  --line-card-border: var(--waiting-card-border);
  --line-card-background: var(--waiting-bg);
  --line-card-text: var(--waiting);
  --line-card-icon: var(--waiting);
}

.notice-entry.error {
  color: var(--danger-text-notice);
}

.notice-entry.error .dot {
  background: var(--danger);
}

.notice-entry.error .what {
  white-space: normal;
}

/* 🔴 **672 · …but the PROVIDER's words are clamped** (`NoticeItem.providersWords`). ⛔ Nothing
   bounds them on the way in, and a wrapped wall of a provider's response body is not a sentence a
   person acts on; three lines of it and the whole on the title is. The app's own sentences are not
   clamped — they are the instruction, and they are bounded by being written here. */
.notice-entry:not(.warn) .what.providers-words {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 3;
  overflow: hidden;
}

.notice-entry:not(.warn) .time {
  flex: 0 0 auto;
  font-family: var(--font-mono);
  opacity: 0.7;
}

.sign-in-action,
.sign-in-details summary {
  color: var(--text);
  cursor: pointer;
  font: inherit;
  white-space: nowrap;
}

.sign-in-action {
  padding: var(--space-1) var(--space-2);
  border: var(--border-width) solid var(--line);
  border-radius: var(--radius-sm);
  background: var(--panel);
}

.sign-in-action:disabled {
  cursor: default;
  opacity: 0.6;
}

.notice-entry:has(:is(.sign-in-details, .error-details)[open]) {
  flex-wrap: wrap;
}
.sign-in-details[open],
.error-details[open] {
  flex-basis: 100%;
  order: 2;
}
.diagnostics {
  max-height: 280px;
  overflow: auto;
  padding: var(--space-4);
  border: var(--border-width) solid var(--line);
  border-radius: var(--radius-sm);
  background: var(--panel);
  color: var(--text);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
</style>
