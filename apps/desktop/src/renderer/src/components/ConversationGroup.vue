<script setup lang="ts">
import { NEEDS_YOU } from '../lib/agent-state'
import type { AgentIdentities, LibraryEntry } from '../../../shared/runtime-ipc'
import { conversationTitle, workerDescription } from '../lib/conversation-list'
import { vButtonKeys } from '../lib/button-keys'
import type { useRailRowViews } from '../composables/useRailRowViews'
import ConversationRow from './ConversationRow.vue'
import ConversationStarButton from './ConversationStarButton.vue'
import type { RailSectionKey } from '../composables/useRailSections'
import type { useRailSections } from '../composables/useRailSections'

defineProps<{
  section: ReturnType<typeof useRailSections>['sections']['value'][number]
  rowsId: string
  collapsed: boolean
  touch?: boolean
  views: Pick<ReturnType<typeof useRailRowViews>, 'identityOf' | 'rowTitle' | 'railView' | 'railCy'>
  onScreenId: string | null
  agents?: AgentIdentities | null
  railMinute: number
  moreRecent: number
  showStars: boolean
  starredEntries: ReadonlyMap<string, LibraryEntry>
}>()
const emit = defineEmits<{
  fold: []
  more: []
  select: [section: RailSectionKey, sessionId: string]
}>()
</script>

<template>
  <section
    class="rail-group"
    :class="{ touch }"
    :data-cy="`rail-section-${section.key}`"
    :data-collapsed="collapsed"
  >
    <p
      v-if="section.otherHeading"
      class="section-label rail-other-heading"
      data-cy="rail-other-conversations"
    >
      Other conversations
    </p>
    <!-- A folded section still shows its count and marks the selected conversation. -->
    <button
      class="section-label section-toggle"
      :class="{ active: section.holdsTheOneOnScreen }"
      type="button"
      :data-cy="`rail-toggle-${section.key}`"
      :data-active="section.holdsTheOneOnScreen"
      :aria-expanded="section.open"
      :aria-controls="section.open ? rowsId : undefined"
      :title="section.holdsTheOneOnScreen ? 'The conversation on screen is in here' : undefined"
      @click="emit('fold')"
    >
      <svg class="icon chev" :class="{ down: section.open }" aria-hidden="true">
        <use href="#i-chevron" />
      </svg>
      <span class="section-name" :title="section.heading">{{ section.heading }}</span>
      <span
        v-if="section.key === 'needs-you'"
        class="count badge"
        data-cy="rail-needs-you"
        :title="`${NEEDS_YOU}: ${section.count}`"
        >{{ section.count }}</span
      >
      <span
        v-else-if="section.count !== null"
        class="count"
        :data-cy="`rail-count-${section.key}`"
        >{{ section.count }}</span
      >
    </button>
    <div
      v-if="section.open"
      :id="rowsId"
      class="rail-group-rows"
      :data-cy="`rail-rows-${section.key}`"
    >
      <template v-for="row in section.rows" :key="row.sessionId">
        <p
          v-if="section.workerHeads.has(row.sessionId)"
          class="rail-worker-heading"
          data-cy="rail-worker-heading"
          :data-identity="section.workerHeads.get(row.sessionId)?.identity"
          :data-giver="section.workerHeads.get(row.sessionId)?.giver"
          :title="section.workerHeads.get(row.sessionId)?.label"
        >
          {{ section.workerHeads.get(row.sessionId)?.label }}
        </p>
        <div class="rail-row" :class="{ 'with-star': showStars }">
          <div
            class="rail-item"
            :class="{ active: row.sessionId === onScreenId }"
            :data-worker="row.worker ? true : undefined"
            role="button"
            tabindex="0"
            :data-cy="`open-${section.key === 'starred' ? 'starred' : 'session'}-${row.sessionId}`"
            :data-session-id="row.sessionId"
            :data-active="row.sessionId === onScreenId"
            :aria-label="views.rowTitle(row)"
            :aria-description="
              [
                row.worker ? workerDescription(row.worker, agents?.identities ?? null) : null,
                row.detail,
                views.identityOf(row)?.address,
                !row.worker && row.named && views.identityOf(row)
                  ? conversationTitle(row.label, row.named)
                  : null,
                views.identityOf(row)?.author?.kind === 'person' ? 'Named by you' : null,
              ]
                .filter(Boolean)
                .join(' ') || undefined
            "
            :aria-describedby="
              !row.brobot && row.opening && !views.identityOf(row)
                ? `${section.rowIdPrefix}-opening-${row.sessionId} ${section.rowIdPrefix}-state-${row.sessionId}`
                : `${section.rowIdPrefix}-state-${row.sessionId}`
            "
            :title="
              collapsed
                ? [
                    row.worker && row.named ? row.label : null,
                    views.rowTitle(row),
                    !row.brobot ? views.identityOf(row)?.address : null,
                    row.worker ? workerDescription(row.worker, agents?.identities ?? null) : null,
                  ]
                    .filter(Boolean)
                    .join('\n')
                : row.worker
                  ? workerDescription(row.worker, agents?.identities ?? null)
                  : undefined
            "
            @click="emit('select', section.key, row.sessionId)"
            v-button-keys
          >
            <ConversationRow
              :row="views.railView(row)"
              :minute="railMinute"
              :id-prefix="section.rowIdPrefix"
              layout="contents"
              :worker="!!row.worker"
              :cy="views.railCy(row)"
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
          <ConversationStarButton
            v-if="showStars"
            class="rail-star"
            :target="starredEntries.get(row.sessionId) ?? row.sessionId"
          />
        </div>
      </template>
    </div>
    <button
      v-if="section.key === 'recent' && section.open && moreRecent > 0"
      class="rail-item rail-show-more"
      type="button"
      data-cy="rail-show-more"
      :aria-label="`Show ${moreRecent} more recent conversations`"
      :title="collapsed ? `Show ${moreRecent} more` : undefined"
      @click="emit('more')"
    >
      <svg class="icon" aria-hidden="true"><use href="#i-chevron" /></svg>
      <span class="rail-copy">Show {{ moreRecent }} more</span>
    </button>
  </section>
</template>

<style scoped src="./ConversationGroup.css"></style>
