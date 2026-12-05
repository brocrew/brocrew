<script setup lang="ts">
import type { ProviderUsageReading } from '../../../shared/runtime-ipc'
import type { useProviderCardUsage } from '../composables/useProviderCardUsage'
import CardSection from './CardSection.vue'

type CardUsage = ReturnType<typeof useProviderCardUsage>

/** A sign-in connection's usage: its warning's own line and each window's reading. */
const props = defineProps<{
  open: boolean
  bodyId: string
  /** The sign-in connection's own warning. */
  usage: CardUsage['signInUsage']['value']
  /** The sign-in connection's readings, which `readingLines` follow one for one. */
  readings: readonly ProviderUsageReading[] | null
  readingLines: CardUsage['readingLines']['value']
  clock: number
}>()

const emit = defineEmits<{ toggle: [] }>()
</script>

<template>
  <CardSection
    class="provider-part connection-details"
    data-cy="provider-usage"
    :data-open="open"
    heading
    accent
    icon="#i-activity"
    :open="open"
    :body-id="bodyId"
    @toggle="emit('toggle')"
  >
    <template #title>Usage</template>
    <div class="part-body">
      <!-- Only this connection's current readings qualify its warnings. -->
      <p
        v-if="props.usage.tone === 'warn'"
        class="line warn"
        :title="props.usage.title ?? undefined"
        data-cy="provider-usage-says"
      >
        {{ props.usage.text }}
      </p>
      <div v-if="props.readingLines && props.readingLines.length > 0" class="usage-windows">
        <div v-for="(line, index) in props.readingLines" :key="line.key" class="usage-window">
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
        </div>
      </div>
    </div>
  </CardSection>
</template>

<style scoped src="./ProviderCard.css"></style>
