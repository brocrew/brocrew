<script setup lang="ts">
import { computed, useId } from 'vue'
import {
  stillOnThePreviousAccount,
  type ConnectionUsage,
  type UsageTotals,
} from '../composables/useConnectionUsage'
import { useWhoCalledWhom } from '../composables/useWhoCalledWhom'
import { agoWords } from '../lib/clock'
import { isNotCurrent, usageWindowLine } from '../lib/usage-limit'
import ProviderLabel from './ProviderLabel.vue'
import ProviderLimitLines from './ProviderLimitLines.vue'
import UsageWindows from './UsageWindows.vue'
import AgentRows from './AgentRows.vue'
import PreviousAccount from './PreviousAccount.vue'
import WorkingCount from './WorkingCount.vue'

/**
 * The usage panel: how many agents work, then one card per connection with agents open. A closed
 * card says its one fact; an open one shows both windows and the conversations running on it.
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

const readAt = computed(() => {
  const times = props.groups.flatMap((group) => group.windows.map((window) => window.reading.at))
  return times.length === 0 ? null : agoWords(Math.min(...times), props.clock)
})

function fact(group: ConnectionUsage): string {
  if (group.atItsLimit !== null) return group.atItsLimit
  if (group.kind === 'API key') return group.noWindows
  const window = factWindow(group)
  if (window === undefined) return group.noWindows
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
      <WorkingCount :count="props.totals.working" />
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
          <WorkingCount
            v-if="group.working.length > 0 || props.openKey !== group.key"
            class="count"
            :count="group.working.length"
            none-when-zero
          />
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
        <span
          v-if="props.openKey !== group.key && group.onThePreviousAccount.size > 0"
          class="left-behind"
          data-cy="usage-previous-account"
        >
          {{ stillOnThePreviousAccount(group.onThePreviousAccount.size) }}
        </span>
      </summary>

      <PreviousAccount
        v-if="group.connectionId !== null && group.onThePreviousAccount.size > 0"
        :connection-id="group.connectionId"
        :count="group.onThePreviousAccount.size"
      />

      <ProviderLimitLines v-if="group.atItsLimit" :usage="null" :at-its-limit="group.atItsLimit" />
      <p v-else-if="group.windows.length === 0" class="quiet">{{ fact(group) }}</p>
      <UsageWindows
        v-if="group.windows.length > 0"
        :readings="group.windows.map((window) => window.reading)"
        :lines="group.windows.map((window) => usageWindowLine(window.reading, props.clock))"
        :clock="props.clock"
        focusable
      />

      <AgentRows
        :agents="group.agents"
        :on-the-previous-account="group.onThePreviousAccount"
        heading="Agent"
        none="No conversations running"
        @open="(id) => emit('open', id)"
      />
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

.at-limit,
.left-behind {
  color: var(--waiting);
}

.left-behind {
  font-size: var(--type-caption);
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

.fact {
  font-size: var(--type-caption);
}

.connections {
  flex: none;
  align-self: flex-end;
  margin-top: var(--space-4);
}
</style>
