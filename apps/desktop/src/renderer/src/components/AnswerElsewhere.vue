<script setup lang="ts">
import {
  ANSWERED_IN_THE_OTHER_WINDOW,
  ANSWERED_ONCE_A_WINDOW_TAKES_IT,
  TAKE_IT_OVER_TO_ANSWER_HERE,
} from '../lib/taking-over'
import type { TakenWithoutThisWindow } from '../lib/session-record'

// The stylesheet below is unscoped so it is built once: this notice loads it, and QuestionCard mounts
// this notice. Each rule reaches only the question card or the notice, at its former scoped weight.

defineProps<{ takenBy: TakenWithoutThisWindow; cy: string }>()
defineEmits<{ takeItOver: [] }>()
</script>

<template>
  <div class="aside answer-elsewhere" :data-cy="`${cy}-answered-elsewhere`">
    <p>
      {{
        takenBy === 'by-no-window' ? ANSWERED_ONCE_A_WINDOW_TAKES_IT : ANSWERED_IN_THE_OTHER_WINDOW
      }}
    </p>
    <button
      v-if="takenBy === 'by-no-window'"
      class="send"
      type="button"
      :data-cy="`${cy}-take-it-over`"
      @click="$emit('takeItOver')"
    >
      {{ TAKE_IT_OVER_TO_ANSWER_HERE }}
    </button>
  </div>
</template>

<style src="./answer-text-and-button.css"></style>
