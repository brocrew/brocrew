<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { InstructionScope, ProviderInstruction } from '../../../shared/instruction-contracts'
import type {
  InstructionSourceResult,
  RevealResult,
  SessionPathTarget,
} from '../../../shared/runtime-ipc'
import DiskFileRow from './DiskFileRow.vue'

const props = defineProps<{
  files: readonly ProviderInstruction[]
  onReadInstruction?: (index: number) => Promise<InstructionSourceResult>
  onRevealPath?: (target: SessionPathTarget) => Promise<RevealResult>
}>()

const SCOPE_WORDS: Record<InstructionScope, string> = {
  profile: 'this profile',
  project: 'this project',
  unknown: 'elsewhere',
}

const noProfileLayer = computed(
  () => props.files.length > 0 && !props.files.some((item) => item.scope === 'profile'),
)

const reading = ref<{ index: number; result: InstructionSourceResult } | null>(null)

let pressed = 0

async function readProvider(index: number): Promise<void> {
  const ask = props.onReadInstruction
  if (!ask) return
  if (reading.value?.index === index) {
    reading.value = null
    return
  }
  reading.value = null
  // Ignore a read that finishes after a new row is selected.
  const token = (pressed += 1)
  const result = await ask(index)
  if (token === pressed) reading.value = { index, result }
}

const revealRefusal = ref<{ index: number; reason: string } | null>(null)

const REVEAL_WORDS: Record<string, string> = {
  'no-path': 'this conversation does not report that file',
  gone: 'there is nothing there any more',
}

async function revealProvider(index: number): Promise<void> {
  const ask = props.onRevealPath
  if (!ask) return
  revealRefusal.value = null
  const said = await ask({ of: 'instruction-source', index })
  if (!said.ok) revealRefusal.value = { index, reason: said.reason }
}

watch(
  () => props.files,
  () => {
    pressed++
    reading.value = null
    revealRefusal.value = null
  },
)
</script>

<template>
  <div>
    <div class="muted lead" data-cy="provider-instructions-lead">Reported by the provider.</div>
    <DiskFileRow
      v-for="(item, index) in props.files"
      :key="item.path"
      class="item flat"
      data-cy="provider-instruction"
      :path="item.path"
      :open-hook="props.onReadInstruction ? 'provider-open' : undefined"
      :reveal-hook="props.onRevealPath ? 'provider-reveal' : undefined"
      read-hook="provider-read"
      reveal-refusal-hook="provider-refusal"
      :result="reading?.index === index ? reading.result : undefined"
      read-note="Read from disk now."
      no-file-note="this conversation does not report that file"
      :reveal-refusal="
        revealRefusal?.index === index
          ? (REVEAL_WORDS[revealRefusal.reason] ?? revealRefusal.reason)
          : undefined
      "
      @open="readProvider(index)"
      @reveal="revealProvider(index)"
    >
      <template #path-note>
        <span class="scope" data-cy="provider-scope" :data-scope="item.scope">
          {{ SCOPE_WORDS[item.scope] }}
        </span>
      </template>
    </DiskFileRow>
    <div v-if="noProfileLayer" class="muted absent" data-cy="provider-instructions-absent">
      Nothing above is this profile's own — every file the provider named belongs to the project or
      to somewhere else.
    </div>
  </div>
</template>

<style scoped>
.item {
  margin-bottom: var(--space-3);
}

.item:last-of-type {
  margin-bottom: 0;
}

.muted {
  color: var(--muted);
}

.lead {
  margin-top: var(--space-4);
}

.flat {
  padding-left: calc(9px + var(--space-3));
}

.scope {
  padding: 0 var(--space-3);
  border: var(--border-width) solid var(--line);
  border-radius: var(--radius-2xs);
  color: var(--muted);
  font-size: var(--type-caption);
  white-space: nowrap;
}

.absent {
  font-style: italic;
}
</style>
