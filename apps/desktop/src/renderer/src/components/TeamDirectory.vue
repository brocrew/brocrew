<script setup lang="ts">
import TeamShelf from './TeamShelf.vue'
import LoadingCards from './LoadingCards.vue'
import ProviderLabel from './ProviderLabel.vue'
import { computed, ref } from 'vue'
import AgentBookButton from './AgentBookButton.vue'
import type { AgentIdentities } from '../../../shared/runtime-ipc'
import type { WhatIsBeingDone } from '../../../shared/what-is-being-done'
import type { AgentStore } from '../lib/agent-store'
import { AGENT_REMOVAL_MEANS } from '../../../shared/agent-roster'
import { activityWords } from '../lib/agent-state'
import {
  workerDescription,
  workerLabel,
  workerState,
  type ListedConversation,
} from '../lib/conversation-list'
import {
  doingSays,
  doingTone,
  teamRoster,
  theirConversations,
  type DirectoryRow,
  type TeamFilter,
  type TeamMemberView,
} from '../lib/team-roster'
import { keptRowsIfSame } from '../lib/kept-if-same'
import { useAgentStore } from '../composables/useAgentStore'
import { useMinuteClock } from '../composables/useMinuteClock'
import AgentState from './AgentState.vue'
import SearchBox from './SearchBox.vue'
import { agentProviderSays, providerNamesIn } from '../lib/front-door-words'
import { counted } from '../../../shared/count-words'
import { useClientProviders } from '../client-provider/injection'
import { useProviderNames } from '../composables/useProviderNames'

const nameOf = useProviderNames(useClientProviders())
const names = computed(() => providerNamesIn(nameOf))
const props = defineProps<{
  agents: AgentIdentities | null
  /** A link opens the exact identity's profile and conversation shelf. */
  focusedIdentity?: string | null
  store?: AgentStore
  /** What every running conversation is doing; null until it is read. */
  beingDone: WhatIsBeingDone | null
  /** The conversations this window holds, which an `Open` press needs. */
  held: readonly string[]
  /** The rail's own list, which each card narrows to its agent; null until it answers. */
  conversations: readonly ListedConversation[] | null
}>()
const emit = defineEmits<{
  open: [slug: string]
  /** The second door on a card, to the agent's rules. */
  openShapes: [slug: string]
  /** Opens a conversation in its one full view, whatever it is doing. */
  openConversation: [id: string]
}>()
const store = props.store ?? useAgentStore()

/**
 * ⛔ **The LIVE minute, for the age line and for nothing else**: one re-render a minute, scheduled to
 * the rollover.
 *
 * ⚑ **593 · it is declared ABOVE the fold**, because {@link TeamRosterInput.now} takes it — a fold
 * that read `Date.now()` itself was not a function of its arguments, and no test could pin the
 * freshness line it produced.
 */
const minute = useMinuteClock()
const query = ref('')
const filter = ref<TeamFilter>('all')
const draftNames = ref<Record<string, string>>({})
const busy = ref<string | null>(null)
const message = ref<string | null>(null)

/** Without the assistant, which comes with the app; a link to it still shows it. */
const agents = computed(() => {
  const { agents, focusedIdentity } = props
  const theirs = agents?.assistant?.agent
  if (!agents || theirs === undefined || focusedIdentity) return agents
  return { ...agents, identities: agents.identities.filter(({ slug }) => slug !== theirs) }
})
const view = computed(() =>
  teamRoster({
    source: agents.value,
    query: query.value,
    filter: filter.value,
    beingDone: props.beingDone,
    now: minute.value,
    listed: props.conversations ?? null,
  }),
)
const visibleMembers = computed(() => {
  const members = view.value?.members ?? []
  return props.focusedIdentity
    ? members.filter((member) => member.identity.id === props.focusedIdentity)
    : members
})
const draftFor = (slug: string, current: string | null): string =>
  draftNames.value[slug] ?? current ?? ''

async function rename(slug: string, current: string | null): Promise<void> {
  busy.value = slug
  const sent = draftNames.value[slug]
  message.value = await store.renameTo(slug, draftFor(slug, current).trim() || null)
  // Once the name is saved the field follows the store, so a later rename elsewhere shows. An edit
  // typed while the save was in flight is still unsaved and stays.
  if (message.value === null && draftNames.value[slug] === sent) delete draftNames.value[slug]
  busy.value = null
}

async function remove(slug: string): Promise<void> {
  busy.value = slug
  message.value = await store.remove(slug)
  busy.value = null
}

/**
 * 🔴 **Each agent's conversations, from the one list** (593; ⚑ D-016 · the rail's list, narrowed) —
 * see {@link theirConversations}. ⛔ `null` is *the list has not answered yet*.
 */
const held = computed(() => new Set(props.held))
type Listed = NonNullable<ReturnType<typeof theirConversations>>[number]

/** The line under a name says what the rows below it do not; the idle sentence says nothing new. */
function doingNeedsItsLine(what: TeamMemberView['doing']): boolean {
  return what.it !== 'not-right-now'
}

/** An idle row says no word: the title alone is the row, and a state is said where there is one. */
function quietIdle(word: string | undefined): string | null {
  return word === undefined || word === 'idle' ? null : word
}

/** Everything a conversation's row says on its hover: its title, its state, what it does, where. */
function conversationHint(member: TeamMemberView, conversation: string, row?: Listed): string {
  const activity = member.atWork.find((one) => one.conversation === conversation)
  const doing = activity
    ? `${activity.doing ? activityWords(activity.doing) : 'Nothing published'} · ${activity.since}`
    : null
  return [
    row?.named ?? member.heading,
    row?.worker ? workerLabel(member.heading, row.worker, row.namingPiece) : null,
    row?.worker ? workerDescription(row.worker, props.agents?.identities ?? null) : null,
    row ? (row.detail ?? workerState(row.word, row.namingPiece)) : null,
    doing,
    row?.says,
    row?.place,
  ]
    .filter(Boolean)
    .join('\n')
}

/** An agent's rows: the shared list's conversations, then live ones it does not carry. */
function directoryRows(member: TeamMemberView): DirectoryRow[] {
  const listed =
    theirConversations(props.conversations, member.identity.slug, held.value, names.value) ?? []
  const known = new Set(listed.map((row) => row.conversation))
  return [
    ...listed.map((row) => ({
      conversation: row.conversation,
      title: row.named ?? member.heading,
      word: quietIdle(row.word),
      detail: row.detail,
      says: row.says,
      server: row.server,
      hint: conversationHint(member, row.conversation, row),
    })),
    ...member.atWork
      .filter((one) => !known.has(one.conversation))
      .map((one) => ({
        conversation: one.conversation,
        title: member.heading,
        word: one.doing ? activityWords(one.doing) : null,
        detail: undefined,
        says: null,
        hint: conversationHint(member, one.conversation),
      })),
  ]
}

/** Each agent's rows. A row that says what it said before is that row, and is not drawn again. */
const shelves = computed<ReadonlyMap<string, readonly DirectoryRow[]>>(
  (was) =>
    new Map(
      visibleMembers.value.map((member) => {
        const slug = member.identity.slug
        const rows = keptRowsIfSame(
          was?.get(slug),
          directoryRows(member),
          (row) => row.conversation,
        )
        return [slug, rows] as const
      }),
    ),
)
const openConversation = (id: string): void => emit('openConversation', id)
const rowsOf = (member: TeamMemberView): readonly DirectoryRow[] =>
  shelves.value.get(member.identity.slug) ?? []
</script>

<template>
  <div>
    <LoadingCards v-if="view === null" :count="3" data-cy="team-loading" />
    <template v-else>
      <div class="team-controls" data-cy="team-controls">
        <SearchBox>
          <input v-model="query" type="search" aria-label="Search team" placeholder="Search team" />
        </SearchBox>
        <select class="bb-input" v-model="filter" aria-label="Filter team">
          <option value="all">Everyone</option>
          <option value="never-run">Never run</option>
          <option value="worked">Has run</option>
        </select>
      </div>

      <p v-if="message" class="team-message" data-cy="team-message">{{ message }}</p>

      <div class="team-count-bar" data-cy="team-count-bar">
        <span class="team-count" data-cy="team-count">{{ view.total }}</span>
        <span>{{ view.total === 1 ? 'agent' : 'agents' }}</span>
        <span
          v-if="view.homeFoldersWithoutIdentity.length > 0"
          class="team-count-note"
          data-cy="team-count-note"
          >+ {{ view.homeFoldersWithoutIdentity.length }}
          {{ view.homeFoldersWithoutIdentity.length === 1 ? 'folder' : 'folders' }} without an
          agent</span
        >
      </div>

      <p v-if="view.total === 0" data-cy="team-none">No agents yet. Create one with New agent.</p>
      <p v-else-if="view.members.length === 0" data-cy="team-no-match">
        No agent here matches that.
      </p>

      <section class="team-grid" data-cy="team-members" aria-label="Team members">
        <article
          v-for="member in visibleMembers"
          :key="member.identity.id"
          class="team-card bb-card"
          :data-cy="`team-card-${member.identity.slug}`"
        >
          <div class="card-head">
            <AgentState size="card" v-bind="member.facets" :label="member.heading" name-beside />
            <div class="card-who">
              <button
                class="team-card-heading"
                type="button"
                :data-cy="`team-open-${member.identity.slug}`"
                @click="emit('open', member.identity.slug)"
              >
                <strong
                  class="team-heading-text"
                  :data-cy="`team-name-${member.identity.slug}`"
                  :title="member.heading"
                  >{{ member.heading }}</strong
                >
              </button>
              <p class="who-line">
                <span class="team-slug">{{ member.identity.slug }}</span>
                <span
                  v-if="props.agents?.services?.includes(member.identity.slug) === true"
                  class="team-service-tag"
                  :data-cy="`team-service-${member.identity.slug}`"
                  >Service</span
                >
              </p>
              <p
                v-if="doingNeedsItsLine(member.doing)"
                class="team-now"
                :class="doingTone(member.doing)"
                :data-doing="member.doing.it"
                :data-cy="
                  member.doing.it === 'never-run'
                    ? `team-never-run-${member.identity.slug}`
                    : `team-now-${member.identity.slug}`
                "
              >
                <span class="dot"></span>{{ doingSays(member.doing) }}
              </p>
            </div>
          </div>

          <p v-if="props.conversations === null" class="shelf-quiet">
            The list of conversations has not answered yet.
          </p>
          <p
            v-else-if="
              rowsOf(member).length === 0 &&
              (!member.neverRun || props.focusedIdentity === member.identity.id)
            "
            class="shelf-quiet"
          >
            No conversation on the list runs as it.
          </p>
          <TeamShelf
            v-if="rowsOf(member).length > 0"
            :rows="rowsOf(member)"
            :agent="member.heading"
            :slug="member.identity.slug"
            @open="openConversation"
          />

          <div class="card-foot">
            <AgentBookButton
              :profile-slug="member.identity.slug"
              :data-cy="`team-shapes-${member.identity.slug}`"
              @open="(profile) => emit('openShapes', profile)"
            />

            <details class="card-more">
              <summary :data-cy="`team-more-${member.identity.slug}`">Details</summary>
              <div class="more-body">
                <p class="more-fact">
                  <span class="more-key">Engine</span>
                  <ProviderLabel
                    v-if="member.use.runsOn.provider !== null"
                    :provider="member.use.runsOn.provider"
                    :data-cy="`team-provider-${member.identity.slug}`"
                  />
                  <span v-else :data-cy="`team-provider-${member.identity.slug}`">{{
                    agentProviderSays(member.use.runsOn, names)
                  }}</span>
                </p>
                <p class="more-fact">
                  <span class="more-key">Recorded</span>
                  <span :data-cy="`team-recorded-${member.identity.slug}`">{{
                    counted(member.use.conversations, 'conversation')
                  }}</span>
                </p>
                <div class="team-actions">
                  <input
                    class="bb-input"
                    :value="draftFor(member.identity.slug, member.identity.displayName)"
                    maxlength="200"
                    :aria-label="`Display name for ${member.heading}`"
                    @input="
                      draftNames[member.identity.slug] = ($event.target as HTMLInputElement).value
                    "
                  />
                  <button
                    class="bb-button"
                    type="button"
                    :disabled="busy === member.identity.slug"
                    :data-cy="`team-rename-${member.identity.slug}`"
                    @click="rename(member.identity.slug, member.identity.displayName)"
                  >
                    Save name
                  </button>
                  <button
                    class="bb-button"
                    type="button"
                    :disabled="!member.canRemove || busy === member.identity.slug"
                    :title="member.canRemove ? 'Remove agent' : member.heldSays.join('; ')"
                    :data-cy="`team-remove-${member.identity.slug}`"
                    @click="remove(member.identity.slug)"
                  >
                    Remove
                  </button>
                </div>
                <p
                  v-if="!member.canRemove"
                  class="team-refusal"
                  :data-cy="`team-removal-refusal-${member.identity.slug}`"
                >
                  This cannot be removed yet: {{ member.heldSays.join('; ') }}.
                </p>
              </div>
            </details>
          </div>
        </article>
      </section>
      <p class="team-removal-means" data-cy="team-removal-means">{{ AGENT_REMOVAL_MEANS }}</p>

      <p v-if="view.asOf" class="team-asof" data-cy="team-asof">Updated {{ view.asOf }}</p>

      <section
        v-if="view.homeFoldersWithoutIdentity.length"
        class="team-orphans"
        data-cy="team-other-home-folders"
      >
        <h2>
          {{
            view.homeFoldersWithoutIdentity.length === 1
              ? 'Another home folder'
              : 'Other home folders'
          }}
        </h2>
        <p data-cy="team-other-home-folders-says">
          {{
            view.homeFoldersWithoutIdentity.length === 1
              ? 'Folder without an agent. Create an agent with this role.'
              : 'Folders without an agent. Create agents with these roles.'
          }}
        </p>
        <ul>
          <li v-for="folder in view.homeFoldersWithoutIdentity" :key="folder">{{ folder }}</li>
        </ul>
      </section>
    </template>
  </div>
</template>

<style scoped src="./TeamDirectory.css"></style>
