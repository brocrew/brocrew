<script setup lang="ts">
import type { ProviderUsageReading } from '../../../shared/runtime-ipc'
import { isNotCurrent, type usageWindowLine } from '../lib/usage-limit'

/** A connection's windows: how much of each is used, and how much of its time has gone. */
const props = defineProps<{
  /** The readings, which `lines` follow one for one. */
  readings: readonly ProviderUsageReading[] | null
  lines: readonly ReturnType<typeof usageWindowLine>[] | null
  clock: number
  /** Where no other control leads to a window: each takes focus, named with its exact reset. */
  focusable?: boolean
}>()
</script>

<template>
  <div
    v-if="props.lines && props.lines.length > 0"
    class="usage-windows"
    :class="{ beside: props.focusable }"
  >
    <div
      v-for="(line, index) in props.lines"
      :key="line.key"
      class="usage-window"
      :tabindex="props.focusable ? 0 : undefined"
      :role="props.focusable ? 'group' : undefined"
      :aria-label="props.focusable ? line.title : undefined"
    >
      <svg class="icon" aria-hidden="true"><use href="#i-clock" /></svg>
      <p class="line" :title="line.title" data-cy="provider-usage-reading">
        {{ line.text }}
        <span v-if="line.status" class="quiet" data-cy="provider-usage-unconfirmed">
          {{ line.status }}
        </span>
      </p>
      <meter
        v-if="props.readings?.[index]?.usedPercent != null"
        min="0"
        max="100"
        :value="props.readings[index]!.usedPercent!"
        :aria-label="line.status ? `${line.fullText} ${line.status}` : line.fullText"
        :class="{
          historical: isNotCurrent(props.readings[index]!, props.clock),
          ahead: line.time?.ahead,
        }"
      />
      <span v-else class="empty-meter" aria-hidden="true"></span>
      <template v-if="line.time">
        <meter
          class="time-meter"
          min="0"
          max="1"
          :value="line.time.fraction"
          :aria-label="
            line.status ? `Time gone in this window · ${line.status}` : 'Time gone in this window'
          "
          :aria-valuetext="line.time.words"
          data-cy="provider-usage-time"
        />
        <p class="time-label" data-cy="provider-usage-time-words">
          time gone · {{ line.time.words }}
        </p>
        <p
          v-if="line.time.ahead"
          class="pace-warning"
          :title="line.paceTitle"
          data-cy="provider-usage-ahead"
        >
          Usage ahead of time
        </p>
      </template>
      <!-- Shown to a keyboard that reaches the window, as its hover shows a pointer. -->
      <p v-if="props.focusable" class="exact" data-cy="usage-window-exact">{{ line.title }}</p>
    </div>
  </div>
</template>

<style scoped src="./usage-windows.css"></style>

<style scoped src="./usage-meter.css"></style>

<style scoped>
/* In the usage panel, the windows stand side by side where they fit. */
.usage-windows.beside {
  grid-template-columns: repeat(auto-fit, minmax(13rem, 1fr));
}

.exact {
  display: none;
  margin: var(--space-2) 0 0;
  color: var(--muted);
  font-size: var(--type-caption);
  white-space: pre-line;
}

.usage-window:focus-visible .exact {
  display: block;
}
</style>
