<script setup lang="ts">
import ProviderLabel from './ProviderLabel.vue'
import { readableError } from '../lib/session-record'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { didIt } from '../../../shared/who-did-it'
import type { Provider } from '@brobot2/shared'
import { useClientApi } from '../client-provider/injection'
import {
  REFUSAL_MEANS,
  type AgentMemoryEntry,
  type AgentMemoryReading,
  type AgentMemoryAmended,
  type MemoryAmendment,
  type MemoryChecked,
} from '../../../shared/agent-memory'
import { shortStamp } from '../lib/clock'
import { memoryWords } from '../lib/memory-words'
import { pathTail } from '../../../shared/path-tail'
import MarkdownWords from './MarkdownWords.vue'
import SheetEntry from './SheetEntry.vue'
import SheetTab from './SheetTab.vue'

const props = defineProps<{ profileSlug: string; active: boolean }>()
const client = useClientApi()
const api = computed(() => client.agents)
const reading = ref<AgentMemoryReading | null>(null)
const loading = ref(false)
const busy = ref(false)
const error = ref<string | null>(null)
const view = ref<'memory' | 'history'>('memory')
const opened = ref<string | null>(null)
const replacement = ref('')
const replacementBytes = computed(() => new TextEncoder().encode(replacement.value).byteLength)
type Preview =
  | {
      kind: 'removed' | 'corrected'
      profile: string
      provider: Provider
      entry: string
      before: string
    }
  | { kind: 'undo'; profile: string; source: MemoryAmendment }
  | { kind: 'check'; profile: string }
const preview = ref<Preview | null>(null)
let epoch = 0
let request = 0
const blocked = computed(
  () =>
    loading.value ||
    busy.value ||
    error.value !== null ||
    reading.value?.changing === true ||
    reading.value?.needsChecking === true,
)

function accept(value: AgentMemoryReading) {
  reading.value = value
}
async function read(provider?: Provider, after?: string) {
  const generation = epoch
  const sequence = ++request
  const profileId = props.profileSlug
  loading.value = true
  error.value = null
  try {
    const value = await api.value?.agentMemory({
      profileId,
      ...(after === undefined ? {} : { after }),
      limit: 20,
    })
    if (generation !== epoch || sequence !== request) return
    if (!value || value.profileId !== profileId) throw new Error('reading unavailable')
    if (provider && reading.value) {
      const selected = value.stores.find((store) => store.provider === provider)
      if (!selected) throw new Error('store unavailable')
      // The next page joins what is shown.
      reading.value = {
        ...value,
        stores: reading.value.stores.map((store) =>
          store.provider === provider
            ? { ...selected, entries: [...store.entries, ...selected.entries] }
            : store,
        ),
      }
    } else accept(value)
  } catch {
    if (generation === epoch && sequence === request) error.value = "Couldn't load memory."
  } finally {
    if (generation === epoch && sequence === request) loading.value = false
  }
}
watch(
  () => props.profileSlug,
  () => {
    epoch++
    request++
    reading.value = null
    view.value = 'memory'
    opened.value = null
    preview.value = null
    replacement.value = ''
    busy.value = false
    void read()
  },
  { immediate: true },
)
onBeforeUnmount(() => {
  epoch++
  request++
})

function edit(provider: Provider, entry: AgentMemoryEntry, kind: 'removed' | 'corrected') {
  if (blocked.value || !entry.amendable || entry.truncated || entry.bytes > 65536) return
  preview.value = {
    kind,
    profile: props.profileSlug,
    provider,
    entry: entry.path,
    before: entry.text,
  }
  replacement.value = entry.text
}
function latest(one: MemoryAmendment) {
  return (
    reading.value?.amendments.find(
      (row) =>
        row.provider === one.provider &&
        row.entry === one.entry &&
        row.outcome !== 'pending' &&
        row.outcome !== 'unchanged',
    )?.id === one.id
  )
}
function canUndo(one: MemoryAmendment) {
  return (
    !blocked.value &&
    latest(one) &&
    one.outcome !== 'pending' &&
    one.outcome !== 'unchanged' &&
    !one.actual?.unreadable &&
    !(one.outcome === 'partial' && one.actual === undefined)
  )
}
function undo(one: MemoryAmendment) {
  if (!canUndo(one)) return
  preview.value = { kind: 'undo', profile: props.profileSlug, source: { ...one } }
}
function check() {
  if (busy.value || loading.value) return
  preview.value = { kind: 'check', profile: props.profileSlug }
}
async function confirm() {
  const chosen = preview.value
  const bridge = api.value
  if (!chosen || !bridge || busy.value || chosen.profile !== props.profileSlug) return
  const generation = epoch
  // Keep the confirmed draft while the command is outstanding.
  const after = replacement.value
  busy.value = true
  error.value = null
  try {
    let result: AgentMemoryAmended | MemoryChecked | null
    if (chosen.kind === 'removed' || chosen.kind === 'corrected') {
      result = await bridge.amendAgentMemory({
        profileId: chosen.profile,
        provider: chosen.provider,
        entry: chosen.entry,
        act: chosen.kind,
        text: chosen.kind === 'removed' ? '' : after,
      })
    } else if (chosen.kind === 'undo') {
      result = await bridge.undoAgentMemory({
        profileId: chosen.profile,
        sourceId: chosen.source.id,
      })
    } else result = await bridge.checkInterruptedMemory({ profileId: chosen.profile })
    if (generation !== epoch) return
    preview.value = null
    if (!result) {
      error.value = REFUSAL_MEANS['change-incomplete']
      return
    }
    accept(result.reading)
    if (!result.done)
      error.value = [REFUSAL_MEANS[result.refused], result.cause].filter(Boolean).join(' ')
  } catch (cause) {
    if (generation === epoch) {
      preview.value = null
      error.value = `${REFUSAL_MEANS['change-incomplete']} ${readableError(cause)}`
    }
  } finally {
    if (generation === epoch) busy.value = false
  }
}
// Files change outside the window, so opening the tab reads them again.
watch(
  () => props.active,
  (active) => {
    if (active && !preview.value && !busy.value) void read()
  },
)
function outcome(one: MemoryAmendment) {
  if (one.outcome === undefined || one.outcome === 'done') return ''
  return {
    pending: 'This change needs checking.',
    partial: 'This change only partly finished.',
    unchanged: 'Nothing changed.',
  }[one.outcome]
}
function done(one: MemoryAmendment) {
  const who =
    one.by.who === 'a-person' ? 'You' : one.by.who === 'the-app-itself' ? 'BroCrew' : didIt(one.by)
  const act = { removed: 'removed', corrected: 'edited', restored: 'restored' }[one.act]
  return `${who} ${act} ${pathTail(one.entry)}`
}
/** Each provider's entries with the index last, where there is anything to say about it. */
const stores = computed(() =>
  (reading.value?.stores ?? [])
    .map((store) => ({
      ...store,
      rows: store.entries
        .map((entry) => ({ entry, key: `${store.provider}/${entry.path}`, ...memoryWords(entry) }))
        .sort((a, b) => Number(a.index) - Number(b.index)),
    }))
    .filter((store) => store.rows.length > 0 || store.refused.length > 0),
)
function toggle(key: string) {
  if (busy.value) return
  preview.value = null
  opened.value = opened.value === key ? null : key
}
function showHistory(show: boolean) {
  if (busy.value) return
  preview.value = null
  opened.value = null
  view.value = show ? 'history' : 'memory'
}
const changing = (entry: AgentMemoryEntry, kind: 'removed' | 'corrected') =>
  preview.value?.kind === kind && preview.value.entry === entry.path
const undoing = (one: MemoryAmendment) =>
  preview.value?.kind === 'undo' && preview.value.source.id === one.id
</script>

<template>
  <SheetTab class="memory-book" data-cy="memory-book">
    <p v-if="loading && !reading" role="status">Reading memory…</p>
    <div v-if="error" class="notice">
      <p role="alert" data-cy="memory-error">{{ error }}</p>
      <button type="button" :disabled="busy || loading" data-cy="memory-reload" @click="read()">
        Try again
      </button>
    </div>
    <template v-if="reading">
      <p v-if="reading.changing" role="status">A change to this memory is still running.</p>
      <div v-if="reading.needsChecking" class="notice" data-cy="memory-needs-checking">
        <template v-if="preview?.kind === 'check'">
          <p>Record memory as it is now? Nothing is restored.</p>
          <button
            type="button"
            class="primary"
            :disabled="busy"
            data-cy="memory-confirm"
            @click="confirm"
          >
            Record
          </button>
          <button type="button" :disabled="busy" data-cy="memory-cancel" @click="preview = null">
            Cancel
          </button>
        </template>
        <template v-else>
          <p>A change didn't finish.</p>
          <button
            type="button"
            :disabled="busy || loading || reading.changing"
            data-cy="memory-check"
            @click="check"
          >
            Check
          </button>
        </template>
      </div>

      <template v-if="view === 'history'">
        <h3>Changes</h3>
        <p v-if="reading.amendments.length === 0" class="hint">No changes yet.</p>
        <ul class="rows" data-cy="memory-history">
          <SheetEntry
            v-for="row in reading.amendments"
            :key="row.id"
            :title="done(row)"
            :meta="shortStamp(row.at)"
            :line="outcome(row)"
            :open="opened === row.id"
            data-cy="memory-history-row"
            @toggle="toggle(row.id)"
          >
            <p v-if="outcome(row)">{{ outcome(row) }}</p>
            <p class="hint"><ProviderLabel :provider="row.provider" /></p>
            <p class="label">Before</p>
            <pre>{{ row.textBefore ?? 'No entry' }}</pre>
            <p class="label">After</p>
            <pre>{{ row.textAfter ?? 'No entry' }}</pre>
            <template v-if="canUndo(row)" #actions>
              <template v-if="undoing(row)">
                <span>Put the earlier text back?</span>
                <button
                  type="button"
                  class="primary"
                  :disabled="busy"
                  data-cy="memory-confirm"
                  @click="confirm"
                >
                  Undo
                </button>
                <button
                  type="button"
                  :disabled="busy"
                  data-cy="memory-cancel"
                  @click="preview = null"
                >
                  Cancel
                </button>
              </template>
              <button v-else type="button" data-cy="memory-undo" @click="undo(row)">
                Undo this change
              </button>
            </template>
          </SheetEntry>
        </ul>
      </template>

      <template v-else>
        <p v-if="stores.length === 0" class="hint" data-cy="memory-empty">Nothing saved yet.</p>
        <section
          v-for="store in stores"
          :key="store.provider"
          :data-cy="`memory-store-${store.provider}`"
          class="store"
        >
          <h3><ProviderLabel :provider="store.provider" /></h3>
          <ul class="rows">
            <SheetEntry
              v-for="row in store.rows"
              :key="row.key"
              :title="row.title"
              :meta="shortStamp(row.entry.modifiedAt)"
              :line="row.line"
              :open="opened === row.key"
              data-cy="memory-entry"
              @toggle="toggle(row.key)"
            >
              <template v-if="changing(row.entry, 'corrected')">
                <textarea
                  v-model="replacement"
                  :disabled="busy"
                  :aria-label="row.title"
                  data-cy="memory-replacement"
                  rows="10"
                ></textarea>
                <p v-if="replacementBytes > 65536" class="hint">Too long to save.</p>
              </template>
              <MarkdownWords v-else data-cy="memory-text" :text="row.body" />
              <p v-if="row.entry.truncated || row.entry.bytes > 65536" class="hint">
                Too large to change here.
              </p>
              <p v-else-if="!row.entry.amendable" class="hint">Read-only.</p>
              <template
                v-if="row.entry.amendable && !row.entry.truncated && row.entry.bytes <= 65536"
                #actions
              >
                <template v-if="changing(row.entry, 'corrected')">
                  <button
                    type="button"
                    class="primary"
                    :disabled="busy || replacement === row.entry.text || replacementBytes > 65536"
                    data-cy="memory-confirm"
                    @click="confirm"
                  >
                    Save
                  </button>
                  <button
                    type="button"
                    :disabled="busy"
                    data-cy="memory-cancel"
                    @click="preview = null"
                  >
                    Cancel
                  </button>
                </template>
                <template v-else-if="changing(row.entry, 'removed')">
                  <span>Remove this entry?</span>
                  <button
                    type="button"
                    class="danger"
                    :disabled="busy"
                    data-cy="memory-confirm"
                    @click="confirm"
                  >
                    Remove
                  </button>
                  <button
                    type="button"
                    :disabled="busy"
                    data-cy="memory-cancel"
                    @click="preview = null"
                  >
                    Cancel
                  </button>
                </template>
                <template v-else>
                  <button
                    type="button"
                    :disabled="blocked"
                    data-cy="memory-correct"
                    @click="edit(store.provider, row.entry, 'corrected')"
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    :disabled="blocked"
                    data-cy="memory-remove"
                    @click="edit(store.provider, row.entry, 'removed')"
                  >
                    Remove
                  </button>
                </template>
              </template>
            </SheetEntry>
          </ul>
          <p v-for="(refused, i) in store.refused" :key="i" class="hint">
            {{ pathTail(refused.path) }}: {{ refused.reason }}
          </p>
          <button
            v-if="store.nextAfter !== undefined && store.nextAfter !== null"
            type="button"
            :disabled="busy || loading || preview !== null"
            :data-cy="`memory-next-${store.provider}`"
            @click="read(store.provider, store.nextAfter)"
          >
            Show more
          </button>
        </section>
      </template>
    </template>

    <template v-if="reading" #actions>
      <button
        v-if="view === 'history'"
        type="button"
        class="start"
        data-cy="memory-back"
        @click="showHistory(false)"
      >
        ‹ Back
      </button>
      <button
        v-else
        type="button"
        class="start"
        data-cy="memory-show-history"
        @click="showHistory(true)"
      >
        History
      </button>
    </template>
  </SheetTab>
</template>

<style scoped>
.store {
  display: flex;
  min-width: 0;
  flex-direction: column;
}
textarea {
  font-family: var(--font-mono);
  font-size: var(--type-small);
}
</style>
