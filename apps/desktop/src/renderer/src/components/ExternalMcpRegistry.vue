<script setup lang="ts">
import SheetShell from './SheetShell.vue'
import LoadingCards from './LoadingCards.vue'
import { computed, ref } from 'vue'
import {
  EXTERNAL_MCP_EVERYONE,
  EXTERNAL_MCP_EVERYONE_MEANS,
  EXTERNAL_MCP_NAME_RULE,
  EXTERNAL_MCP_NONE_YET,
  EXTERNAL_MCP_REMOVAL_MEANS,
  EXTERNAL_MCP_TAKES_EFFECT,
} from '../../../shared/external-mcp'
import { foldProfileName } from '../../../shared/runtime-ipc'
import type { AgentStore } from '../lib/agent-store'
import { useAgentStore } from '../composables/useAgentStore'

/** Manage the registry of external MCP servers. */
const props = withDefaults(defineProps<{ store?: AgentStore }>(), { store: undefined })
const emit = defineEmits<{ close: [] }>()

const store = props.store ?? useAgentStore()

const name = ref('')
const url = ref('')
const adding = ref(false)
/** The refusal the last Add came back with, or null. Cleared when anything is edited. */
const addRefusal = ref<string | null>(null)
/** The refusal the last Remove came back with, or null. */
const removeRefusal = ref<string | null>(null)
/** Which row is being removed, so a second press cannot race the first. */
const removing = ref<string | null>(null)

const servers = computed(() => store.identities.value?.externalMcpServers ?? [])

/** ⚑ What will be stored, while it is being typed — `NewAgent`'s idiom, for its reason. */
const folded = computed(() => foldProfileName(name.value.trim()))

/**
 * ⛔ **Blocked by an EMPTY field and by nothing else.** Both halves of the name rule and the whole
 * of the URL rule live at the door, which is where the sentences are — see the docblock. There is
 * nothing for the far side to refuse when a box is blank, which is the one case this can answer
 * without composing a second opinion.
 */
const blocked = computed(() => adding.value || folded.value === '' || url.value.trim() === '')

async function add(): Promise<void> {
  if (blocked.value) return
  adding.value = true
  addRefusal.value = await store.registerExternalMcp({
    name: name.value,
    url: url.value,
    reach: 'everyone',
  })
  adding.value = false
  // ⛔ **The boxes are cleared only on success** — a refusal a person has to retype is a refusal
  // they cannot act on (`425`), and the commonest one here is *the server was not running*.
  if (addRefusal.value !== null) return
  name.value = ''
  url.value = ''
}

async function remove(serverId: string): Promise<void> {
  removing.value = serverId
  removeRefusal.value = await store.removeExternalMcp(serverId)
  removing.value = null
}

function touched(): void {
  addRefusal.value = null
  removeRefusal.value = null
}

/** `Mod+Enter` adds, the way every other confirming surface in this app does. */
function onKey(event: KeyboardEvent): void {
  if ((event.metaKey || event.ctrlKey) && event.key === 'Enter' && !blocked.value) void add()
}
</script>

<template>
  <SheetShell
    glyph="M"
    class="external-mcp"
    data-cy="external-mcp-registry"
    @keydown="onKey"
    @close="emit('close')"
  >
    <template #header>
      <strong data-cy="external-mcp-title">External tools</strong>
      <small>Local tools shared across agents</small>
    </template>

    <template #body>
      <LoadingCards v-if="!store.loaded.value" :count="2" data-cy="external-mcp-loading" />
      <p
        v-else-if="store.loadError.value"
        class="note err"
        data-cy="external-mcp-load-error"
        role="alert"
      >
        <svg class="icon"><use href="#i-alert" /></svg>
        <span>{{ store.loadError.value }}</span>
      </p>

      <template v-else>
        <!-- ⛔ **An empty registry is a real state and is not an error** — it is what every install
             starts in: `0032` creates the table empty and no migration seeds it.
             🔴 **566 · this paragraph was FALSE and had been since `524`.** It read *"it grants
             nobody until you tick it on an agent's own sheet"*, which `HO-048` §1 withdrew when the
             default became *available to every identity* — the radio eight lines below this one,
             pre-selected. ⚠️ **`524` corrected the rail's copy of the same sentence and the test
             comment that pinned it, and missed this one**; `566` found it grepping `grants nobody`.
             ⚑ **Now the one constant three surfaces share** — see {@link EXTERNAL_MCP_NONE_YET},
             whose docblock carries the measurement. -->
        <p v-if="servers.length === 0" class="note" data-cy="external-mcp-none">
          {{ EXTERNAL_MCP_NONE_YET }}
        </p>

        <div v-else class="rows" data-cy="external-mcp-rows">
          <div
            v-for="server in servers"
            :key="server.id"
            class="row"
            :data-cy="`external-mcp-row-${server.name}`"
          >
            <span class="row-copy">
              <strong>{{ server.name }}</strong>
              <small class="mono">{{ server.url }}</small>
              <small :data-cy="`external-mcp-row-reach-${server.name}`">
                {{ EXTERNAL_MCP_EVERYONE }}
              </small>
            </span>
            <span class="spacer"></span>
            <button
              type="button"
              :disabled="removing !== null"
              :data-cy="`external-mcp-remove-${server.name}`"
              @click="remove(server.id)"
            >
              {{ removing === server.id ? 'Removing…' : 'Remove' }}
            </button>
          </div>
          <!-- 🔴 **Said BEFORE the press, not after it** (`367` §2's rule as this app applies it):
               a person is told what a thing does before they choose it. ⛔ Removing is the only way
               to change an address, so the cascade is on the path they actually walk. -->
          <p class="note" data-cy="external-mcp-removal-means">{{ EXTERNAL_MCP_REMOVAL_MEANS }}</p>
        </div>

        <div class="field">
          <span class="lbl">
            Name
            <em
              v-if="folded !== '' && folded !== name.trim()"
              class="stored"
              data-cy="external-mcp-folded"
            >
              Stored as {{ folded }}
            </em>
          </span>
          <input
            v-model="name"
            type="text"
            placeholder="jira"
            spellcheck="false"
            autocomplete="off"
            data-cy="external-mcp-name"
            @input="touched"
          />
          <!-- ⚑ The RULE, not a refusal: a person is told the alphabet before they meet it. The
               reserved name and the `__` rule are the door's sentences and are not restated here. -->
          <p class="note" data-cy="external-mcp-name-note">
            Tool namespace: {{ EXTERNAL_MCP_NAME_RULE }}.
          </p>
        </div>

        <div class="field">
          <span class="lbl">Address</span>
          <input
            v-model="url"
            type="text"
            placeholder="http://127.0.0.1:8765/mcp"
            spellcheck="false"
            autocomplete="off"
            data-cy="external-mcp-url"
            @input="touched"
          />
        </div>

        <p class="note" data-cy="external-mcp-everyone-means">
          {{ EXTERNAL_MCP_EVERYONE }}. {{ EXTERNAL_MCP_EVERYONE_MEANS }}
        </p>
        <p class="note" data-cy="external-mcp-when">{{ EXTERNAL_MCP_TAKES_EFFECT }}</p>
      </template>

      <!-- Action feedback survives a separate failure to refresh the server list. -->
      <p v-if="addRefusal" class="note err block" data-cy="external-mcp-add-refusal" role="alert">
        <svg class="icon"><use href="#i-alert" /></svg>
        <span>{{ addRefusal }}</span>
      </p>
      <p
        v-if="removeRefusal"
        class="note err block"
        data-cy="external-mcp-remove-refusal"
        role="alert"
      >
        <svg class="icon"><use href="#i-alert" /></svg>
        <span>{{ removeRefusal }}</span>
      </p>
    </template>

    <template #actions>
      <button type="button" data-cy="external-mcp-cancel" @click="emit('close')">Close</button>
      <button
        class="primary"
        type="button"
        :disabled="blocked"
        data-cy="external-mcp-add"
        @click="add"
      >
        <!-- ⚑ **`Checking…` and not `Adding…`**: what the press is waiting for is the SERVER's
             answer — the collision preflight is the rail — and a person whose server is not running
             needs to know that is what took the time. -->
        {{ adding ? 'Checking…' : 'Add server' }}
      </button>
    </template>
  </SheetShell>
</template>

<style scoped src="./sheet-field-presentation.css"></style>

<style scoped>
.spacer {
  flex: 1;
}

.icon {
  width: 14px;
  height: 14px;
}

.rows {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
}

.row {
  display: flex;
  align-items: center;
  padding: var(--space-4) var(--space-5);
  border: var(--border-width) solid var(--line);
  border-radius: var(--radius-md);
  background: var(--panel-2);
  gap: var(--space-5);
}

.row-copy {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: var(--space-2);
}

.row-copy strong {
  color: var(--text);
  font-size: var(--type-caption);
}

.row-copy small {
  overflow: hidden;
  color: var(--muted);
  font-size: var(--type-caption);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mono {
  font-family: var(--font-mono);
}

.row button {
  padding: var(--space-3) var(--space-5);
  font-size: var(--type-caption);
}

.field input {
  font-family: var(--font-mono);
}
</style>
