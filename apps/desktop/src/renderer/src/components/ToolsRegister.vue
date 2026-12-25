<script setup lang="ts">
import { computed, ref } from 'vue'
import {
  EXTERNAL_MCP_EVERYONE_MEANS,
  EXTERNAL_MCP_NONE_YET,
  EXTERNAL_MCP_REGISTER_IS,
  EXTERNAL_MCP_REGISTER_IS_NOT_A_REPORT,
  EXTERNAL_MCP_REMOVAL_MEANS,
  EXTERNAL_MCP_TAKES_EFFECT,
} from '../../../shared/external-mcp'
import type { ProviderCapabilityMap } from '../../../shared/runtime-ipc'
import {
  registeredServers,
  registeredWords,
  whatEachProviderDoesWithThem,
} from '../lib/the-servers-this-app-registered'
import type { AgentStore } from '../lib/agent-store'
import { useAgentStore } from '../composables/useAgentStore'
import { usePersonsQueue } from '../lib/persons-queue'
import McpServerRequests from './McpServerRequests.vue'
import LoadingCards from './LoadingCards.vue'
import ProviderLabel from './ProviderLabel.vue'

/**
 * Settings → Tools: the MCP servers a person connected, and the way to the plugins. A row is what
 * was configured and makes no claim about whether the server is running.
 */
const props = withDefaults(
  defineProps<{
    /** ⚑ Injected in tests, the way {@link ExternalMcpRegistry} takes it — same store, same read. */
    store?: AgentStore
    /**
     * 🔴 **`566` §4.2 — what each provider does with a registered server, in its own words.**
     *
     * ⛔ **`null` is *nobody has asked the capability door yet* and draws NO block** (`086`). It is
     * not *every provider hands them over* and it is not *none does*.
     */
    capabilities?: ProviderCapabilityMap | null
    /**
     * ⚑ **The moment a registration's age is measured against** — sampled once per mount, which is
     * argued in {@link registeredWords}.
     */
    now?: number
    /** Whether Settings has a Plugins tab to open. */
    pluginsHere?: boolean
  }>(),
  { store: undefined, capabilities: null, now: () => Date.now(), pluginsHere: false },
)

const emit = defineEmits<{
  /** ⛔ **Emitted, never performed** — the overlay is `RuntimeScreen`'s, as every overlay is. */
  addServer: []
  openPlugins: []
}>()

const store = props.store ?? useAgentStore()
const removing = ref<string | null>(null)
const removeRefusal = ref<string | null>(null)

async function remove(serverId: string): Promise<void> {
  if (removing.value !== null) return
  removing.value = serverId
  removeRefusal.value = null
  try {
    removeRefusal.value = await store.removeExternalMcp(serverId)
  } finally {
    removing.value = null
  }
}

/** ⚑ The fold, in a module a mutation row can reach — `468`'s rule. */
const servers = computed(() => registeredServers(store.identities.value))
const standings = computed(() => whatEachProviderDoesWithThem(props.capabilities))

/**
 * The agents' requests to register a server, drawn above the registered ones, with the ones decided
 * here; no band when there are none.
 */
const queue = usePersonsQueue()
const requested = computed(() => queue.serverRequests.value?.rows.length ?? 0)
const settledHere = computed(() => queue.serverRequestsSettled.value.length)
</script>

<template>
  <section
    class="tools-surface bb-conversation-ground bb-register-surface"
    data-cy="tools-register"
    data-chat-theme="light"
  >
    <div class="page bb-register-page">
      <header class="page-head">
        <div class="head-copy">
          <p data-cy="tools-register-is">{{ EXTERNAL_MCP_REGISTER_IS }}</p>
          <p v-if="props.pluginsHere">
            <button
              class="bb-link"
              type="button"
              data-cy="tools-open-plugins"
              @click="emit('openPlugins')"
            >
              Plugins
            </button>
            are on their own tab.
          </p>
        </div>
        <span class="head-spacer"></span>
        <button
          class="primary bb-button bb-button--primary"
          type="button"
          data-cy="tools-add-server"
          @click="emit('addServer')"
        >
          Add server…
        </button>
      </header>

      <div class="tools-main">
        <section v-if="requested + settledHere > 0" class="band" data-cy="tools-asked-for">
          <div class="band-bar">
            <h2 class="bb-heading">Asked for by agents</h2>
            <span class="band-spacer"></span>
            <span class="count bb-chip" data-cy="tools-asked-for-count">{{ requested }}</span>
          </div>
          <McpServerRequests place="tools" />
        </section>
        <section class="band">
          <div class="band-bar">
            <h2 class="bb-heading">MCP servers</h2>
            <span class="band-spacer"></span>
            <span
              v-if="store.loaded.value && !store.loadError.value"
              class="count bb-chip"
              data-cy="tools-count"
              >{{ servers.length }}</span
            >
          </div>

          <LoadingCards v-if="!store.loaded.value" :count="2" data-cy="tools-loading" />
          <p
            v-else-if="store.loadError.value"
            class="note err"
            data-cy="tools-load-error"
            role="alert"
          >
            <svg class="icon"><use href="#i-alert" /></svg>
            <span>{{ store.loadError.value }}</span>
          </p>

          <template v-else>
            <p v-if="servers.length === 0" class="empty" data-cy="tools-none">
              {{ EXTERNAL_MCP_NONE_YET }}
            </p>

            <ul v-else class="rows bb-plain-list bb-plain-list--wide" data-cy="tools-rows">
              <li
                v-for="server in servers"
                :key="server.id"
                class="row bb-card"
                :data-cy="`tools-row-${server.name}`"
              >
                <span class="row-head">
                  <strong :data-cy="`tools-name-${server.name}`">{{ server.name }}</strong>
                </span>
                <code class="address" :data-cy="`tools-url-${server.name}`">{{ server.url }}</code>
                <span class="row-foot">
                  <small :data-cy="`tools-registered-${server.name}`">{{
                    registeredWords(server.registeredAt, props.now)
                  }}</small>
                </span>
                <button
                  type="button"
                  class="bb-button"
                  :disabled="removing !== null"
                  :data-cy="`tools-remove-${server.name}`"
                  @click="remove(server.id)"
                >
                  {{ removing === server.id ? 'Removing…' : 'Remove' }}
                </button>
              </li>
            </ul>
          </template>
          <p v-if="removeRefusal" class="note err" role="alert" data-cy="tools-remove-refusal">
            {{ removeRefusal }}
          </p>
        </section>
      </div>

      <details class="more" data-cy="tools-details">
        <summary>Details</summary>
        <template v-if="standings.length > 0">
          <h3>When agents ask</h3>
          <dl data-cy="tools-providers">
            <div
              v-for="standing in standings"
              :key="standing.provider"
              :data-cy="`tools-provider-${standing.provider}`"
            >
              <dt><ProviderLabel :provider="standing.provider" /></dt>
              <dd :data-cy="`tools-provider-says-${standing.provider}`">{{ standing.says }}</dd>
            </div>
          </dl>
        </template>
        <p data-cy="tools-auto-means">{{ EXTERNAL_MCP_EVERYONE_MEANS }}</p>
        <h3>Your MCP servers</h3>
        <p data-cy="tools-not-a-report">{{ EXTERNAL_MCP_REGISTER_IS_NOT_A_REPORT }}</p>
        <p data-cy="tools-removal-means">{{ EXTERNAL_MCP_REMOVAL_MEANS }}</p>
        <p data-cy="tools-takes-effect">{{ EXTERNAL_MCP_TAKES_EFFECT }}</p>
      </details>
    </div>
  </section>
</template>

<style scoped>
.page {
  padding: var(--space-12);
  gap: var(--space-12);
}

.page-head {
  display: flex;
  align-items: flex-start;
  max-width: none;
  gap: var(--space-6);
}

.head-copy p {
  margin: var(--space-3) 0 0;
  color: var(--text-soft);
  font-size: var(--type-body);
  line-height: var(--leading-relaxed);
}

.head-spacer {
  flex: 1;
}

.page-head button {
  flex: 0 0 auto;
}

.band {
  display: flex;
  max-width: none;
  flex-direction: column;
  gap: var(--space-4);
}

.band-bar {
  display: flex;
  align-items: center;
  padding-bottom: var(--space-3);
  border-bottom: var(--border-width) solid var(--line);
  gap: var(--space-3);
}

.band-bar h2 {
  margin: 0;
  color: var(--text);
}

.band-spacer {
  flex: 1;
}

.count {
  color: var(--faint);
  font-family: var(--font-mono);
  font-size: var(--type-caption);
}

.row {
  display: flex;
  min-width: 0;
  flex-direction: column;

  gap: var(--space-3);
}

.row-head {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: var(--space-4);
}

.row-head strong {
  color: var(--text);
  font-size: var(--type-reading);
}

.address {
  color: var(--text-soft);
  font-family: var(--font-mono);
  font-size: var(--type-small);
  line-height: var(--leading-relaxed);
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}

.row-foot {
  display: flex;
  flex-wrap: wrap;
  color: var(--faint);
  font-size: var(--type-caption);
  gap: var(--space-2) var(--space-5);
}

.row > button {
  align-self: flex-start;
}

.empty,
.note {
  display: flex;
  margin: 0;
  max-width: var(--measure-message);
  color: var(--muted);
  font-size: var(--type-caption);
  gap: var(--space-3);
  line-height: var(--leading-relaxed);
}

.note.err {
  color: var(--danger);
}

.note .icon {
  width: 14px;
  height: 14px;
  flex: 0 0 auto;
  margin-top: 1px;
}

.head-copy {
  min-width: 0;
}
/* The agents' requests sit above the servers. */
.tools-main {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: var(--space-12);
}
/* A link inside a sentence reads at the sentence's own size. */
.head-copy .bb-link {
  padding: 0;
  font-size: inherit;
}
.more {
  color: var(--muted);
  font-size: var(--type-small);
  line-height: var(--leading-relaxed);
}
.more summary {
  width: fit-content;
  cursor: pointer;
}
.more h3 {
  margin: var(--space-6) 0 var(--space-2);
  color: var(--text);
  font-size: var(--type-small);
}
.more p,
.more dl,
.more dd {
  margin: 0;
}
.more dl > div {
  display: flex;
  flex-wrap: wrap;
  gap: 0 var(--space-4);
}
.more dt {
  color: var(--text);
}
</style>
