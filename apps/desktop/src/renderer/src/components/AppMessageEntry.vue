<script setup lang="ts">
import { computed } from 'vue'
import SystemTranscriptEntryFrame from './SystemTranscriptEntryFrame.vue'
import ModelGotSwitch from './ModelGotSwitch.vue'
import OutsideCard from './OutsideCard.vue'
import { clockTime } from '../../../shared/clock'
import { fullTime } from '../lib/clock'
import { noticeMark, THE_APP_IS_THE_AUTHOR } from '../../../shared/app-notice'
import { GO_AHEAD_AUTHORSHIP, GO_AHEAD_SENDER } from '../lib/plan-mode'
import type { AppNoticeItem, ContinuationItem, TranscriptItem } from '../lib/transcript'

const props = defineProps<{
  item: (AppNoticeItem | ContinuationItem) & Pick<TranscriptItem, 'at' | 'ordinal'>
  /** Inside an answer's card, which already folds it. */
  withinAnswer?: boolean
}>()

const goAhead = computed(() => props.item.kind === 'continuation')
const rowHook = computed(() => (goAhead.value ? 'continuation' : 'app-notice'))
const mark = computed(() =>
  props.item.kind === 'appNotice' ? noticeMark(props.item.notice) : 'sent for you',
)
/** An app notice folds to one line in the card answers and work reports use. */
const folds = computed(() => !goAhead.value && !props.withinAnswer)
</script>

<template>
  <component
    :is="folds ? OutsideCard : 'div'"
    v-bind="
      folds
        ? {
            shifted: false,
            exchange: {
              heading: `${THE_APP_IS_THE_AUTHOR} · ${mark}`,
              text: item.text,
              at: item.at,
            },
          }
        : {}
    "
  >
    <SystemTranscriptEntryFrame :data-cy="rowHook">
      <template #meta>
        <strong :data-cy="`${rowHook}-sender`">
          {{ goAhead ? GO_AHEAD_SENDER : THE_APP_IS_THE_AUTHOR }}
        </strong>
        <span
          :class="[goAhead ? 'on-your-behalf' : 'about', 'system-entry-mark']"
          :data-cy="`${rowHook}-mark`"
        >
          {{ mark }}
        </span>
        <span class="time">{{ clockTime(item.at) }}</span>
      </template>
      <div
        class="msg-body"
        :data-cy="`${rowHook}-message`"
        :data-at="clockTime(item.at)"
        :title="fullTime(item.at)"
      >
        {{ item.text }}
      </div>
      <ModelGotSwitch
        :words="item.text"
        :sent="goAhead ? (item.sent ?? item.text) : item.sent"
        :together="item.sentWithOthers === true"
        :go-ahead="goAhead"
        :ordinal="item.ordinal"
      />
      <p v-if="goAhead" class="why" data-cy="continuation-why">{{ GO_AHEAD_AUTHORSHIP }}</p>
    </SystemTranscriptEntryFrame>
  </component>
</template>

<style scoped>
.why {
  margin: var(--space-2) 0 0;
  color: var(--faint);
  font-size: var(--type-caption);
  line-height: 1.5;
}
</style>
