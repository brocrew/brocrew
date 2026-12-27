<script setup lang="ts">
import { computed } from 'vue'
import SystemTranscriptEntryFrame from './SystemTranscriptEntryFrame.vue'
import ModelGotSwitch from './ModelGotSwitch.vue'
import OutsideCard from './OutsideCard.vue'
import MarkdownWords from './MarkdownWords.vue'
import FileRows from './FileRows.vue'
import type { PathsHere } from '../composables/useMessagePaths'
import type { FilesOnScreen } from '../lib/files-kept'
import { wordsAndTheirFiles } from '../lib/words-and-their-files'
import { clockTime } from '../../../shared/clock'
import { fullTime } from '../lib/clock'
import {
  A_BACKGROUND_TASK_ENDED,
  noticeMark,
  THE_APP_IS_THE_AUTHOR,
} from '../../../shared/app-notice'
import { GO_AHEAD_AUTHORSHIP, GO_AHEAD_SENDER } from '../lib/plan-mode'
import type { AppNoticeItem, ContinuationItem, TranscriptItem } from '../lib/transcript'

const props = defineProps<{
  item: (AppNoticeItem | ContinuationItem) & Pick<TranscriptItem, 'at' | 'ordinal'>
  /** Inside an answer's card, which already folds it and says who wrote it. */
  withinAnswer?: boolean
  kept?: FilesOnScreen | null
  canOpenDocument?: boolean
  paths?: PathsHere | null
}>()
const emit = defineEmits<{ openDocument: [resourceId: string] }>()

const said = computed(() => wordsAndTheirFiles(props.item.text, props.kept ?? null))

const goAhead = computed(() => props.item.kind === 'continuation')
const rowHook = computed(() => (goAhead.value ? 'continuation' : 'app-notice'))
const mark = computed(() =>
  props.item.kind === 'appNotice' ? noticeMark(props.item.notice) : 'sent for you',
)
/** The folded line. A notice kept in a pause carries the provider's own words, for the agent. */
const folded = computed(() =>
  props.item.kind === 'appNotice' && props.item.notice === 'background-work-that-ended-in-a-pause'
    ? A_BACKGROUND_TASK_ENDED
    : said.value.text,
)
/**
 * The go-ahead is BroBot's own row. An app notice folds to one line in the card answers and work
 * reports use, whose line names the app, so it opens to its words alone, as a work report does.
 */
const wrapper = computed(() =>
  goAhead.value
    ? { component: SystemTranscriptEntryFrame, props: { 'data-cy': 'continuation' } }
    : props.withinAnswer
      ? { component: 'div', props: { 'data-cy': 'app-notice' } }
      : {
          component: OutsideCard,
          props: {
            'data-cy': 'app-notice',
            shifted: false,
            exchange: {
              heading: `${THE_APP_IS_THE_AUTHOR} · ${mark.value}`,
              text: folded.value,
              at: props.item.at,
            },
          },
        },
)
</script>

<template>
  <component :is="wrapper.component" v-bind="wrapper.props">
    <template v-if="goAhead" #meta>
      <strong data-cy="continuation-sender">{{ GO_AHEAD_SENDER }}</strong>
      <span class="on-your-behalf system-entry-mark" data-cy="continuation-mark">{{ mark }}</span>
      <span class="time">{{ clockTime(item.at) }}</span>
    </template>
    <div
      class="msg-body"
      :data-cy="`${rowHook}-message`"
      :data-at="clockTime(item.at)"
      :title="fullTime(item.at)"
    >
      <MarkdownWords :text="said.text" />
    </div>
    <FileRows
      :files="said.files"
      :can-open="props.canOpenDocument ?? false"
      :paths="props.paths"
      @open-document="(resourceId) => emit('openDocument', resourceId)"
    />
    <ModelGotSwitch
      :words="item.text"
      :sent="goAhead ? (item.sent ?? item.text) : item.sent"
      :together="item.sentWithOthers === true"
      :go-ahead="goAhead"
      :ordinal="item.ordinal"
    />
    <p v-if="goAhead" class="why" data-cy="continuation-why">{{ GO_AHEAD_AUTHORSHIP }}</p>
  </component>
</template>

<style scoped src="./transcript-entry-presentation.css"></style>
<style scoped>
.why {
  margin: var(--space-2) 0 0;
  color: var(--faint);
  font-size: var(--type-caption);
  line-height: 1.5;
}
</style>
