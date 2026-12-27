<script setup lang="ts">
import TabStrip from './TabStrip.vue'
import { computed, watch } from 'vue'
import type { AgentIdentities } from '../../../shared/runtime-ipc'
import type { WhatIsBeingDone } from '../../../shared/what-is-being-done'
import type { AgentStore } from '../lib/agent-store'
import type { ListedConversation } from '../lib/conversation-list'
import TeamDirectory from './TeamDirectory.vue'
import TeamForest from './TeamForest.vue'
import ForestWindows from './ForestWindows.vue'
import TeamProfileGraph from './TeamProfileGraph.vue'
import type { ForestRow, ForestView } from '../lib/the-forest'
import type { ForestWindow } from '../../../shared/the-whole-forest'
import { useTeamTab, type TeamTab } from '../composables/useMainTab'
import { NEW_AGENT } from '../lib/where-agents-are-created'

const props = withDefaults(
  defineProps<{
    agents: AgentIdentities | null
    /** A link opens the exact identity's profile and conversation shelf. */
    focusedIdentity?: string | null
    store?: AgentStore
    /**
     * 🔴 **575's complete reading of what every running conversation is doing** — the other half of
     * the door, `byIdentity`, which reached no surface between `575` and here.
     */
    beingDone?: WhatIsBeingDone | null
    /** ⛔ **The conversations THIS window holds** — the precondition for an `Open` press. */
    held?: readonly string[]
    /**
     * 🔴 **The one list of conversations** — the rail's own (`SideRail.theOneList`), which
     * each card's *Conversations* shelf narrows to its agent. ⛔ `null` is *the list has not answered
     * yet*, and a shelf says so rather than drawing *none*.
     */
    conversations?: readonly ListedConversation[] | null
    /** Folded Graph facts; null is not asked yet, never an empty tree.
     * Provider names are read separately through the selected catalogue. */
    forest?: ForestView | null
    forestWindow?: ForestWindow
    forestCounts?: Readonly<Record<ForestWindow, number>> | null
    forestPending?: boolean
    forestError?: string | null
  }>(),
  {
    store: undefined,
    beingDone: null,
    held: () => [],
    conversations: null,
    forest: null,
    forestWindow: 'day',
    forestCounts: null,
    forestPending: false,
    forestError: null,
  },
)
const emit = defineEmits<{
  forestWindow: [window: ForestWindow]
  create: []
  open: [slug: string]
  /**
   * ⛔ **626 · the second door on a card** — `EXT-015` §1's Team-page entry to the popup.
   * ⚠️ Named for what it OPENS rather than for the sheet's component, the way `open` is: this page
   * raises gestures and performs none of them.
   */
  openShapes: [slug: string]
  /**
   * ⚑ **D-017b · open a conversation in its one full view** — every row's and every forest node's
   * press, whatever the conversation is doing. The screen draws it.
   */
  openConversation: [id: string]
}>()

/**
 * 🔴 **641 · which of the two views this page is showing.**
 *
 * ⛔ **Component-local, and deliberately NOT a `RESERVED_PLACES` word.** ⚠️ `useSurface`'s places
 * are DESTINATIONS — a thing the rail can send somebody to and the palette can name — and
 * `EXT-015` §1's principle is that this is *the same page, learned once*. ⚑ A tab that became a
 * place would make the Team page two entries in every list that enumerates them, which is the
 * opposite of what `641` §4.3 asked for: *"A tab, not a replacement. The existing Team list
 * stays."*
 */
const TEAM_VIEWS: readonly { id: TeamTab; label: string }[] = [
  { id: 'roster', label: 'Directory' },
  { id: 'forest', label: 'Who called whom' },
  { id: 'profile-graph', label: 'Profile graph' },
]
const showing = useTeamTab()
// A link to a profile leads to the Directory, whichever tab was shown last.
watch(
  () => props.focusedIdentity,
  (identity) => {
    if (identity) showing.value = 'roster'
  },
  { immediate: true },
)

/**
 * What each tab is drawn from. A tab that is not shown keeps the last it was given, so nothing is
 * redrawn behind the shown one, and showing it again gives it today's.
 */
const directory = computed<InstanceType<typeof TeamDirectory>['$props']>((was) =>
  was && showing.value !== 'roster'
    ? was
    : {
        agents: props.agents,
        focusedIdentity: props.focusedIdentity,
        beingDone: props.beingDone,
        held: props.held,
        conversations: props.conversations,
      },
)
interface ForestTab {
  readonly drawn: InstanceType<typeof TeamForest>['$props']
  readonly filter: InstanceType<typeof ForestWindows>['$props']
}
const forestTab = computed<ForestTab>((was) =>
  was && showing.value !== 'forest'
    ? was
    : {
        // Before it is first shown it is given nothing, so a kept graph isn't drawn behind a list.
        drawn:
          showing.value === 'forest'
            ? { view: props.forest, pending: props.forestPending, error: props.forestError }
            : { view: null, pending: true },
        filter: { window: props.forestWindow, counts: props.forestCounts },
      },
)

/**
 * Open a pressed forest node in its full conversation view, whatever its current state.
 */
function pressForest(row: ForestRow): void {
  emit('openConversation', row.conversation)
}
</script>

<template>
  <section
    class="team-workspace"
    :class="{ 'showing-forest': showing === 'forest' }"
    data-cy="team-workspace"
    data-chat-theme="light"
  >
    <header class="team-header">
      <h1 class="bb-page-title">Team</h1>
      <button
        class="bb-button bb-button--primary"
        type="button"
        data-cy="team-create"
        @click="emit('create')"
      >
        {{ NEW_AGENT }}
      </button>
    </header>

    <TabStrip
      v-model="showing"
      class="team-tabs"
      :tabs="TEAM_VIEWS"
      label="How to read the team"
      :tab-id="(one) => `team-tab-${one}`"
      :panel-id="(one) => `team-panel-${one}`"
      cy="team-tab-"
      data-cy="team-tabs"
    />

    <div
      v-show="showing === 'forest'"
      id="team-panel-forest"
      class="team-forest-panel"
      role="tabpanel"
      aria-labelledby="team-tab-forest"
      data-cy="team-panel-forest"
    >
      <TeamForest
        v-bind="forestTab.drawn"
        @retry="emit('forestWindow', props.forestWindow)"
        @press="pressForest"
      >
        <template #filters>
          <ForestWindows v-bind="forestTab.filter" @choose="emit('forestWindow', $event)" />
        </template>
      </TeamForest>
    </div>

    <div
      v-show="showing === 'profile-graph'"
      id="team-panel-profile-graph"
      role="tabpanel"
      aria-labelledby="team-tab-profile-graph"
      data-cy="team-panel-profile-graph"
    >
      <TeamProfileGraph :active="showing === 'profile-graph'" @open="emit('open', $event)" />
    </div>

    <div
      v-show="showing === 'roster'"
      id="team-panel-roster"
      role="tabpanel"
      aria-labelledby="team-tab-roster"
      data-cy="team-panel-roster"
    >
      <TeamDirectory
        v-bind="directory"
        :store="props.store"
        @open="emit('open', $event)"
        @open-shapes="emit('openShapes', $event)"
        @open-conversation="emit('openConversation', $event)"
      />
    </div>
  </section>
</template>

<style scoped src="./TeamWorkspace.css"></style>
