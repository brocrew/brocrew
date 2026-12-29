<script setup lang="ts">
import type { AgentIdentities, LibraryEntry } from '../../../shared/runtime-ipc'
import type { useRailRowViews } from '../composables/useRailRowViews'
import ConversationGroupItem from './ConversationGroupItem.vue'
import WaitingBadge from './WaitingBadge.vue'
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
const onSelect = (section: RailSectionKey, sessionId: string): void =>
  emit('select', section, sessionId)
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
      :aria-label="
        collapsed
          ? [
              section.heading,
              section.key === 'needs-you' ? section.rows.length : (section.count ?? ''),
            ]
              .join(' ')
              .trim()
          : undefined
      "
      :data-active="section.holdsTheOneOnScreen"
      :aria-expanded="section.open"
      :aria-controls="section.open ? rowsId : undefined"
      :title="section.holdsTheOneOnScreen ? 'The conversation on screen is in here' : undefined"
      @click="emit('fold')"
    >
      <svg class="icon bb-chevron" :class="{ open: section.open }" aria-hidden="true">
        <use href="#i-chevron" />
      </svg>
      <span class="section-name" :title="section.heading">{{ section.heading }}</span>
      <WaitingBadge
        v-if="section.key === 'needs-you'"
        :count="section.rows.length"
        :partial="false"
        data-cy="rail-needs-you"
      />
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
      <ConversationGroupItem
        v-for="row in section.rows"
        :key="row.sessionId"
        :row="row"
        :view="views.railView(row)"
        :cy="views.railCy(row)"
        :title="views.rowTitle(row)"
        :identity="views.identityOf(row)"
        :heading-label="section.workerHeads.get(row.sessionId)?.label"
        :heading-identity="section.workerHeads.get(row.sessionId)?.identity"
        :heading-giver="section.workerHeads.get(row.sessionId)?.giver"
        :section-key="section.key"
        :row-id-prefix="section.rowIdPrefix"
        :on-screen="row.sessionId === onScreenId"
        :collapsed="collapsed"
        :brief="!touch"
        :agents="agents"
        :rail-minute="railMinute"
        :show-stars="showStars"
        :star-target="starredEntries.get(row.sessionId) ?? row.sessionId"
        @select="onSelect"
      />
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
