<script setup lang="ts">
import { computed, useId } from 'vue'
import type { ConnectionUsage, UsageTotals } from '../composables/useConnectionUsage'
import { useWhoCalledWhom, type RunningConversation } from '../composables/useWhoCalledWhom'
import { byConversation } from '../../../shared/what-is-being-done'
import { formatTokens } from '../lib/context-meter'
import { agoWords } from '../lib/clock'
import { isNotCurrent, usageWindowLine } from '../lib/usage-limit'
import ProviderLabel from './ProviderLabel.vue'
import UsageWindows from './UsageWindows.vue'

/**
 * The usage panel: how many agents work, then one card per connection with agents open. A closed
 * card says its one fact; an open one shows both windows and the conversations working on it.
 */
const props = defineProps<{
  groups: readonly ConnectionUsage[]
  totals: UsageTotals
  clock: number
  /** The one card that is open. */
  openKey: string | null
}>()

const emit = defineEmits<{
  'update:openKey': [key: string | null]
  open: [conversation: string]
  connections: []
}>()

const cast = useWhoCalledWhom()
/** One name for the cards' disclosures, so opening one closes another. */
const disclosures = `usage-card-${useId()}`

const listed = computed(
  () => new Map((cast.listedConversations.value ?? []).map((row) => [row.sessionId, row])),
)
const atWork = computed(() =>
  cast.atWork.value === null ? null : byConversation(cast.atWork.value),
)

/** The tokens a conversation holds, or null where none has been reported. */
function contextOf(conversation: string): number | null {
  const reading = atWork.value?.get(conversation)?.context
  return reading === null || reading === undefined || reading.kind === 'unknown'
    ? null
    : reading.used
}

function rowsOf(working: readonly RunningConversation[]) {
  return working
    .map((row) => ({
      ...row,
      who: listed.value.get(row.sessionId)?.label ?? 'Conversation',
      label: listed.value.get(row.sessionId)?.named?.label ?? null,
      context: contextOf(row.sessionId),
    }))
    .sort((a, b) => (b.context ?? -1) - (a.context ?? -1))
}

const readAt = computed(() => {
  const times = props.groups.flatMap((group) => group.windows.map((window) => window.reading.at))
  return times.length === 0 ? null : agoWords(Math.min(...times), props.clock)
})

function fact(group: ConnectionUsage): string {
  if (group.atItsLimit !== null) return group.atItsLimit
  if (group.kind === 'API key') return 'No limit to show'
  const window = factWindow(group)
  if (window === undefined) return 'Usage not read yet'
  const line = usageWindowLine(window.reading, props.clock)
  return line.status ? `${line.text} · ${line.status}` : line.text
}

/** The window a closed card speaks of: the most used, else one whose reset alone was said. */
function factWindow(group: ConnectionUsage) {
  return group.tightest ?? group.windows.find((window) => window.reading.resetsAt !== null)
}

/** The bar beside a closed card's fact, with a window bar's looks; none without an amount. */
function factBars(group: ConnectionUsage) {
  const reading = group.tightest?.reading
  if (reading === undefined) return []
  const line = usageWindowLine(reading, props.clock)
  const historical = isNotCurrent(reading, props.clock)
  return [
    {
      used: reading.usedPercent!,
      label: line.status ? `${line.fullText} ${line.status}` : line.fullText,
      historical,
      ahead: !historical && (group.atItsLimit !== null || line.time?.ahead === true),
    },
  ]
}

function toggled(key: string, event: Event): void {
  const open = (event.target as HTMLDetailsElement).open
  if (open && props.openKey !== key) emit('update:openKey', key)
  else if (!open && props.openKey === key) emit('update:openKey', null)
}
</script>

<template>
  <div class="top">
    <span class="heading" data-cy="usage-heading">Usage and agents</span>
    <span v-if="readAt" class="quiet read" data-cy="usage-read">Read {{ readAt }}</span>
  </div>
  <div class="head">
    <strong data-cy="usage-working">
      {{
        props.totals.working === null ? 'Agents not read yet' : `${props.totals.working} working`
      }}
    </strong>
    <span v-if="props.totals.open !== null" class="quiet" data-cy="usage-totals">
      of {{ props.totals.open }} agents open ·
      <span data-cy="usage-memory" :title="props.totals.unmeasured ?? undefined">
        {{ props.totals.memory ?? 'memory not read yet' }}
      </span>
      <template v-if="props.totals.memory && !props.totals.unmeasured"> memory</template>
    </span>
  </div>

  <div class="cards" data-cy="usage-cards">
    <details
      v-for="group in props.groups"
      :key="group.key"
      class="card"
      :name="disclosures"
      :open="props.openKey === group.key"
      :data-cy="`usage-card-${group.key}`"
      @toggle="(event) => toggled(group.key, event)"
    >
      <summary>
        <span class="title">
          <span class="connection">
            <ProviderLabel :provider="group.provider" /> <strong>{{ group.connectionName }}</strong>
            <template v-if="group.kind && group.kind !== group.connectionName">
              · {{ group.kind }}</template
            >
          </span>
          <span
            v-if="group.agents.some((row) => row.sessionId === cast.shownConversation.value)"
            class="bb-chip bb-chip--accent"
            data-cy="usage-this-conversation"
          >
            This conversation
          </span>
          <span v-if="group.working.length > 0 || props.openKey !== group.key" class="count">
            {{ group.working.length === 0 ? 'None working' : `${group.working.length} working` }}
          </span>
        </span>
        <span v-if="props.openKey !== group.key" class="fact">
          <template v-if="group.kind === 'subscription'">
            <meter
              v-for="(bar, index) in factBars(group)"
              :key="index"
              min="0"
              max="100"
              :value="bar.used"
              :aria-label="bar.label"
              :class="{ historical: bar.historical, ahead: bar.ahead }"
            />
            <span v-if="factBars(group).length === 0" class="empty-meter" aria-hidden="true"></span>
          </template>
          <span :class="{ 'at-limit': group.atItsLimit }" data-cy="usage-fact">
            {{ fact(group) }}
          </span>
        </span>
      </summary>

      <p v-if="group.windows.length === 0 || group.atItsLimit" class="quiet">{{ fact(group) }}</p>
      <UsageWindows
        v-if="group.windows.length > 0"
        :readings="group.windows.map((window) => window.reading)"
        :lines="group.windows.map((window) => usageWindowLine(window.reading, props.clock))"
        :clock="props.clock"
        focusable
      />

      <p v-if="group.working.length === 0" class="quiet">No conversations working</p>
      <div v-else class="working">
        <div class="row labels" aria-hidden="true">
          <span>Working now</span><span>Model</span><span>Effort</span><span>Context</span>
        </div>
        <button
          v-for="row in rowsOf(group.working)"
          :key="row.sessionId"
          type="button"
          class="row"
          title="Open the conversation"
          :disabled="cast.goTo.value === null"
          :data-cy="`usage-row-${row.sessionId}`"
          @click="emit('open', row.sessionId)"
        >
          <span class="who">
            <strong>{{ row.who }}</strong> <code v-if="row.label">{{ row.label }}</code>
          </span>
          <code>{{ row.model ?? '—' }}</code>
          <span>{{ row.reasoningEffort ?? '—' }}</span>
          <span>{{ row.context === null ? '—' : formatTokens(row.context) }}</span>
        </button>
      </div>
    </details>
  </div>

  <button
    v-if="cast.openConnections.value"
    type="button"
    class="bb-button bb-button--quiet connections"
    data-cy="usage-connections"
    @click="emit('connections')"
  >
    Connections →
  </button>
</template>

<style scoped src="./usage-meter.css"></style>

<style scoped>
.top {
  display: flex;
  flex: none;
  align-items: baseline;
  gap: var(--space-4);
  padding-bottom: var(--space-2);
}

.heading {
  color: var(--muted);
  font-size: var(--type-caption);
  font-weight: var(--fw-semibold);
  letter-spacing: var(--tracking-normal);
  text-transform: uppercase;
}

.fact {
  display: flex;
  align-items: center;
  gap: var(--space-5);
}

.fact meter,
.fact .empty-meter {
  flex: none;
  width: 8rem;
  margin-top: 0;
}

.at-limit {
  color: var(--waiting);
}

.head {
  display: flex;
  flex: none;
  flex-wrap: wrap;
  align-items: baseline;
  gap: var(--space-4);
  padding-bottom: var(--space-5);
}

.quiet {
  color: var(--muted);
  font-size: var(--type-caption);
}

.read {
  margin-left: auto;
}

.cards {
  display: grid;
  overflow-y: auto;
  min-height: 0;
  align-content: start;
  gap: var(--space-4);
}

.card {
  min-width: 0;
  padding: var(--space-5);
  border: var(--border-width) solid var(--line);
  border-radius: var(--radius-sm);
  background: var(--panel-2);
  overflow-wrap: anywhere;
}

summary {
  display: grid;
  gap: var(--space-3);
  cursor: default;
  list-style: none;
}

.title {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: var(--space-4);
}

.connection {
  min-width: 0;
}

.count {
  margin-left: auto;
}

.fact,
.working {
  font-size: var(--type-caption);
}

.working {
  display: grid;
  margin-top: var(--space-5);
}

.row {
  display: grid;
  grid-template-columns: minmax(0, 2fr) minmax(0, 2fr) minmax(0, 1fr) minmax(0, 1fr);
  gap: var(--space-4);
  padding: var(--space-2) var(--space-3);
  border: 0;
  border-radius: var(--radius-xs);
  background: transparent;
  color: var(--text);
  font: inherit;
  text-align: left;
}

button.row:hover:enabled {
  background: var(--wash-4);
}

.labels {
  color: var(--muted);
}

.connections {
  flex: none;
  align-self: flex-end;
  margin-top: var(--space-4);
}
</style>
