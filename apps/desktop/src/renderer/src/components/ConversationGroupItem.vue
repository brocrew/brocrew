<script setup lang="ts">
import type { AgentIdentities, LibraryEntry } from '../../../shared/runtime-ipc'
import type { ConversationIdentity } from '../../../shared/conversation-title'
import { conversationTitle, workerDescription } from '../lib/conversation-list'
import { vButtonKeys } from '../lib/button-keys'
import type { ConversationRowCy, ConversationRowView } from '../lib/conversation-row'
import type { RailSectionKey, RailSectionRow } from '../composables/useRailSections'
import ConversationRow from './ConversationRow.vue'
import ConversationStarButton from './ConversationStarButton.vue'

/**
 * 1516 · One conversation in a rail section. Its own component so that `ConversationRow`'s slot is
 * not inside the section's list: a slot given inside a `v-for` makes Vue update that row on every
 * update of the section, and under many agents that redrew every row many times a second. Here a
 * row is drawn again only when something it shows changed.
 */
const props = defineProps<{
  row: RailSectionRow
  view: ConversationRowView
  cy: ConversationRowCy
  title: string
  identity: ConversationIdentity | null | undefined
  /**
   * The worker heading drawn above this row, when it is the first of its worker's rows. Given in
   * parts, as the section builds the heading afresh each time.
   */
  headingLabel?: string
  headingIdentity?: string | null
  headingGiver?: string | null
  sectionKey: RailSectionKey
  rowIdPrefix: string
  onScreen: boolean
  /** With a mouse, when and where are on the line's hover. */
  brief: boolean
  collapsed: boolean
  agents?: AgentIdentities | null
  railMinute: number
  showStars: boolean
  starTarget: LibraryEntry | string
}>()
const emit = defineEmits<{ select: [section: RailSectionKey, sessionId: string] }>()
</script>

<template>
  <p
    v-if="headingLabel !== undefined"
    class="rail-worker-heading"
    data-cy="rail-worker-heading"
    :data-identity="headingIdentity"
    :data-giver="headingGiver"
    :title="headingLabel"
  >
    {{ headingLabel }}
  </p>
  <div class="rail-row" :class="{ 'with-star': showStars }">
    <div
      class="rail-item"
      :class="{ active: onScreen }"
      :data-worker="row.worker ? true : undefined"
      role="button"
      tabindex="0"
      :data-cy="`open-${sectionKey === 'starred' ? 'starred' : 'session'}-${row.sessionId}`"
      :data-session-id="row.sessionId"
      :data-active="onScreen"
      :aria-label="title"
      :aria-description="
        [
          row.worker ? workerDescription(row.worker, agents?.identities ?? null) : null,
          row.detail,
          identity?.address,
          !row.worker && row.named && identity ? conversationTitle(row.label, row.named) : null,
          identity?.author?.kind === 'person' ? 'Named by you' : null,
        ]
          .filter(Boolean)
          .join(' ') || undefined
      "
      :aria-describedby="
        !row.brobot && row.opening && !identity
          ? `${rowIdPrefix}-opening-${row.sessionId} ${rowIdPrefix}-state-${row.sessionId}`
          : `${rowIdPrefix}-state-${row.sessionId}`
      "
      :title="
        collapsed
          ? [
              row.worker && row.named ? row.label : null,
              title,
              !row.brobot ? identity?.address : null,
              row.worker ? workerDescription(row.worker, agents?.identities ?? null) : null,
            ]
              .filter(Boolean)
              .join('\n')
          : row.worker
            ? workerDescription(row.worker, agents?.identities ?? null)
            : undefined
      "
      @click="emit('select', props.sectionKey, row.sessionId)"
      v-button-keys
    >
      <ConversationRow
        :row="view"
        :minute="railMinute"
        :id-prefix="rowIdPrefix"
        layout="contents"
        :worker="!!row.worker"
        :brief="brief"
        :cy="cy"
      >
        <template #lead>
          <svg v-if="row.facets === null" class="icon" aria-hidden="true">
            <use href="#i-chat" />
          </svg>
          <span
            v-if="collapsed && row.named"
            class="work-label"
            aria-hidden="true"
            :data-cy="`rail-work-label-${row.sessionId}`"
            >{{ row.named.label }}</span
          >
        </template>
      </ConversationRow>
    </div>
    <ConversationStarButton v-if="showStars" class="rail-star" :target="starTarget" :name="title" />
  </div>
</template>

<style scoped src="./ConversationGroup.css"></style>
