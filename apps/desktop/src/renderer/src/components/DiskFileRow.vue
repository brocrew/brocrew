<script setup lang="ts">
import type { ConfigFileResult, InstructionSourceResult } from '../../../shared/runtime-ipc'
import { fileManagerHere } from '../lib/this-computer'
import DiskFilePreview from './DiskFilePreview.vue'

defineProps<{
  path?: string
  openHook?: string
  revealHook?: string
  readHook: string
  readRefusalHook?: string
  revealRefusalHook?: string
  result?: ConfigFileResult | InstructionSourceResult
  readNote: string
  noFileNote: string
  revealRefusal?: string
}>()
const emit = defineEmits<{ open: []; reveal: [] }>()
const fileManager = fileManagerHere()
const READ_WORDS = {
  gone: 'there is nothing there any more',
  'not-readable': 'it cannot be shown as text here',
  unreadable: 'it is there, and it could not be read',
}
</script>

<template>
  <div>
    <div class="line">
      <span v-if="path !== undefined" class="path">{{ path }}</span>
      <slot name="path-note" />
    </div>
    <div v-if="openHook || revealHook" class="acts">
      <button
        v-if="openHook"
        class="act"
        type="button"
        :aria-expanded="!!result"
        :data-cy="openHook"
        @click="emit('open')"
      >
        <svg class="icon"><use href="#i-eye" /></svg>
        Open
      </button>
      <button
        v-if="revealHook"
        class="act"
        type="button"
        :data-cy="revealHook"
        @click="emit('reveal')"
      >
        <svg class="icon"><use href="#i-folder" /></svg>
        {{ fileManager }}
      </button>
    </div>
    <slot name="before-read" />
    <div v-if="result" class="read" :data-cy="readHook">
      <template v-if="result.ok">
        <div class="muted">{{ readNote }}</div>
        <DiskFilePreview :file="result" />
      </template>
      <div v-else class="refused" :data-cy="readRefusalHook">
        {{
          result.reason === 'no-path' || result.reason === 'no-source'
            ? noFileNote
            : READ_WORDS[result.reason]
        }}
      </div>
    </div>
    <div v-if="revealRefusal !== undefined" class="refused" :data-cy="revealRefusalHook">
      {{ revealRefusal }}
    </div>
  </div>
</template>

<style scoped>
.path {
  cursor: text;
  font-family: var(--font-mono);
  font-size: var(--type-small);
  overflow-wrap: anywhere;
  user-select: all;
}

.refused {
  color: var(--disk-file-refusal-ink, var(--waiting));
  font-style: italic;
}

.line,
.acts {
  display: flex;
  flex-wrap: wrap;
}

.line {
  align-items: baseline;
  gap: var(--space-3) var(--space-4);
}

.acts {
  margin-top: var(--space-3);
  gap: var(--space-3);
}

.read {
  margin-top: var(--space-3);
}

.read .muted {
  color: var(--muted);
  margin-bottom: var(--space-3);
  font-size: var(--type-small);
}
</style>

<style scoped src="../styles/disk-file-action.css"></style>
