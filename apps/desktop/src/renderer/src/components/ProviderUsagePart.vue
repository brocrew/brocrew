<script setup lang="ts">
import type { ProviderCondition } from '../../../shared/provider-limit'
import type { ProviderUsageReading } from '../../../shared/runtime-ipc'
import type { useProviderCardUsage } from '../composables/useProviderCardUsage'
import ProviderPartHead from './ProviderPartHead.vue'

type CardUsage = ReturnType<typeof useProviderCardUsage>

/** A provider card's Usage part: the warning's own line and each window's reading. */
const props = defineProps<{
  open: boolean
  bodyId: string
  name: string
  limit: ProviderCondition | null
  limitsRead: boolean | null
  readings: readonly ProviderUsageReading[] | null
  clock: number
  usage: CardUsage['usage']['value']
  readingLines: CardUsage['readingLines']['value']
}>()

const emit = defineEmits<{ toggle: [] }>()
</script>

<template>
  <section class="part" data-cy="provider-usage" :data-open="open">
    <ProviderPartHead
      icon="#i-activity"
      title="Usage"
      :open="open"
      :controls="bodyId"
      @toggle="emit('toggle')"
    />
    <div v-show="open" :id="bodyId" class="part-body">
      <!-- The warnings' own read: said only when it adds something to the readings below. -->
      <p
        v-if="props.limitsRead !== null || props.limit !== null || !readingLines?.length"
        class="line"
        :class="{ warn: usage.tone === 'warn' }"
        :title="usage.title ?? undefined"
        data-cy="provider-usage-says"
      >
        {{ usage.text }}
      </p>
      <p v-if="readingLines === null" class="line quiet">Reading…</p>
      <p
        v-else-if="readingLines.length === 0"
        class="line quiet usage-empty"
        data-cy="provider-usage-none"
      >
        Usage is unknown. No reading yet from {{ name }}.
      </p>
      <div v-else class="usage-windows">
        <div v-for="(line, index) in readingLines" :key="line.key" class="usage-window">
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
            :aria-label="line.status ? `${line.text} ${line.status}` : line.text"
            :class="{
              historical:
                props.readings[index]!.unconfirmed === true ||
                (props.readings[index]!.resetsAt !== null &&
                  props.readings[index]!.resetsAt! <= props.clock),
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
                line.status
                  ? `Time gone in this window · ${line.status}`
                  : 'Time gone in this window'
              "
              :aria-valuetext="line.time.words"
              data-cy="provider-usage-time"
            />
            <p class="time-label" data-cy="provider-usage-time-words">{{ line.time.words }}</p>
            <p
              v-if="line.time.ahead"
              class="pace-warning"
              :title="line.paceTitle"
              data-cy="provider-usage-ahead"
            >
              Usage ahead of time
            </p>
          </template>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped src="./ProviderCard.css"></style>
