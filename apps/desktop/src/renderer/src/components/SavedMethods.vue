<script setup lang="ts">
import { readableError } from '../lib/session-record'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import type {
  MethodBody,
  MethodChangeResult,
  MethodChangeSummary,
  MethodDeleteSelection,
  MethodLibrary,
  MethodLibraryItem,
  MethodProblem,
} from '../../../shared/saved-method-library'
import { useClientApi } from '../client-provider/injection'
import { fullTime, shortDay, shortStamp } from '../lib/clock'
import LoadingCards from './LoadingCards.vue'
import MarkdownWords from './MarkdownWords.vue'
import SheetEntry from './SheetEntry.vue'
import SheetTab from './SheetTab.vue'

const props = defineProps<{ profileSlug: string; active: boolean }>()
const client = useClientApi()
const bridge = computed(() => client.agents)
const PAGE = 20
const library = ref<MethodLibrary | null>(null)
const inventoryLoading = ref(false)
const inventoryError = ref<string | null>(null)
const view = ref<'methods' | 'history'>('methods')
const openedChange = ref<string | null>(null)
const history = ref<readonly MethodChangeSummary[]>([])
const historyLoading = ref(false)
const historyError = ref<string | null>(null)
const historyNext = ref(false)
const moreLoading = ref(false)
const selected = ref<{
  profileId: string
  item: MethodLibraryItem
  indexState: MethodLibrary['indexState']
  truncated: boolean
} | null>(null)
const body = ref<MethodBody | null>(null)
const bodyLoading = ref(false)
const bodyError = ref<string | null>(null)
type Preview =
  | {
      kind: 'delete'
      profileId: string
      name: string
      itemKind: MethodLibraryItem['kind']
      selection: MethodDeleteSelection
    }
  | { kind: 'undo'; profileId: string; change: MethodChangeSummary }
  | { kind: 'check'; profileId: string }
const preview = ref<Preview | null>(null)
const previewRefused = ref(false)
const busy = ref(false)
const message = ref<string | null>(null)
let epoch = 0
let activeProfile = props.profileSlug
let inventorySequence = 0
let historySequence = 0
let bodySequence = 0

const problems: Record<MethodProblem, string> = {
  missing: 'The file is missing.',
  link: 'This is a link. It is read-only here.',
  'not-a-file': "This isn't a regular file. It is read-only here.",
  'too-large': 'This file is too large to read here.',
  unreadable: "BroCrew couldn't read this file.",
}
const refusals: Record<string, string> = {
  'changed-or-unreadable': 'Files changed or couldn’t be read. Cancel and try again.',
  'not-latest-change': 'Changed since this preview. Try again.',
  'nothing-to-restore': "This change can't be undone against the current files.",
  'unfinished-change': 'An interrupted change needs to be checked first.',
  'history-unreadable': 'Can’t read the change history. Try again.',
  'no-interrupted-change': 'There is no interrupted change to check.',
  'settlement-pending': "The observation couldn't be recorded. Try again.",
  'confirmation-required': 'Confirm the preview before making this change.',
  'person-required': 'Only a person can make this change.',
  'no-such-agent': 'This agent is no longer available.',
  'unsafe-name': "This file can't be changed here.",
  'change-not-started': "The change couldn't be started. Try again.",
  'bad-pagination': "This page couldn't be read. Try again.",
}
function refusal(reason: string): string {
  return refusals[reason] ?? "BroCrew couldn't complete this action. Try again."
}
function sourceDate(change: MethodChangeSummary): string | null {
  const source = history.value.find((one) => one.id === change.sourceId)
  return source ? fullTime(source.createdAt) : null
}
function status(change: MethodChangeSummary): string {
  if (change.noEffect) return 'No change'
  if (change.outcome === 'pending') return 'Needs checking.'
  if (change.outcome === 'partial') return 'Only partly finished.'
  return 'Done'
}
const canDelete = computed(() => {
  const one = selected.value
  if (
    !one ||
    one.profileId !== props.profileSlug ||
    !one.item.canDelete ||
    one.truncated ||
    one.indexState === 'problem'
  )
    return false
  if (one.item.kind === 'missing-reference') return one.item.problem === 'missing'
  return !one.item.problem && body.value?.ok === true && body.value.key === one.item.key
})
const staleBody = computed(
  () => selected.value && body.value?.ok && body.value.key !== selected.value.item.key,
)

/** Reads the first page, or with `more` the page after what is shown. */
async function readInventory(more = false): Promise<void> {
  const api = bridge.value
  const generation = epoch
  const sequence = ++inventorySequence
  const profileId = props.profileSlug
  const shown = more ? library.value : null
  if (shown) moreLoading.value = true
  else inventoryLoading.value = true
  inventoryError.value = null
  try {
    const answer = api
      ? await api.agentMethods({ profileId, offset: shown?.nextOffset ?? 0, limit: PAGE })
      : null
    if (generation !== epoch || sequence !== inventorySequence) return
    library.value =
      answer && shown
        ? { ...answer, offset: shown.offset, items: [...shown.items, ...answer.items] }
        : answer
    if (!answer) inventoryError.value = "Saved methods aren't available for this agent."
  } catch {
    if (generation !== epoch || sequence !== inventorySequence) return
    library.value = null
    inventoryError.value = "Couldn't load saved methods."
  } finally {
    if (generation === epoch && sequence === inventorySequence) {
      inventoryLoading.value = false
      moreLoading.value = false
    }
  }
}
async function readHistory(more = false): Promise<void> {
  const api = bridge.value
  const generation = epoch
  const sequence = ++historySequence
  const profileId = props.profileSlug
  const shown = more ? history.value : []
  historyLoading.value = !more
  historyError.value = null
  try {
    const answer = api
      ? await api.agentMethodChanges({ profileId, offset: shown.length, limit: PAGE + 1 })
      : null
    if (generation !== epoch || sequence !== historySequence) return
    history.value = answer?.ok ? [...shown, ...answer.changes.slice(0, PAGE)] : []
    historyNext.value = answer?.ok === true && answer.changes.length > PAGE
    if (!answer?.ok)
      historyError.value = answer
        ? [refusal(answer.reason), answer.cause].filter(Boolean).join(' ')
        : "Change history isn't available for this agent."
  } catch {
    if (generation !== epoch || sequence !== historySequence) return
    history.value = []
    historyNext.value = false
    historyError.value = "Couldn't load the change history."
  } finally {
    if (generation === epoch && sequence === historySequence) historyLoading.value = false
  }
}
function clearSelection(): void {
  bodySequence++
  selected.value = null
  body.value = null
  bodyError.value = null
  bodyLoading.value = false
}
function refresh(): void {
  if (busy.value) return
  if (!preview.value) clearSelection()
  message.value = null
  void readInventory()
  void readHistory()
}
async function select(item: MethodLibraryItem): Promise<void> {
  const api = bridge.value
  const reading = library.value
  if (
    !reading ||
    activeProfile !== props.profileSlug ||
    busy.value ||
    preview.value ||
    inventoryLoading.value
  )
    return
  clearSelection()
  const generation = epoch
  const sequence = ++bodySequence
  const profileId = props.profileSlug
  selected.value = {
    profileId,
    item: { ...item, references: item.references.map((one) => ({ ...one })) },
    indexState: reading.indexState,
    truncated: reading.truncated,
  }
  if (item.problem) return
  bodyLoading.value = true
  try {
    const answer = api ? await api.agentMethodBody({ profileId, key: item.key }) : null
    if (generation !== epoch || sequence !== bodySequence) return
    body.value = answer
    if (!answer) bodyError.value = "BroCrew couldn't read this method. Try again."
    else if (!answer.ok) bodyError.value = problems[answer.problem]
    if (!answer?.ok || answer.key !== item.key) {
      void readInventory()
      void readHistory()
    }
  } catch {
    if (generation !== epoch || sequence !== bodySequence) return
    bodyError.value = "BroCrew couldn't read this method. Try again."
    void readInventory()
    void readHistory()
  } finally {
    if (generation === epoch && sequence === bodySequence) bodyLoading.value = false
  }
}
function previewDelete(): void {
  const one = selected.value
  if (!one || !canDelete.value || busy.value || preview.value) return
  previewRefused.value = false
  message.value = null
  preview.value = {
    kind: 'delete',
    profileId: one.profileId,
    name: one.item.name,
    itemKind: one.item.kind,
    selection: {
      confirmed: true,
      key: one.item.key,
    },
  }
}
function previewUndo(change: MethodChangeSummary): void {
  if (activeProfile !== props.profileSlug || !change.canUndo || busy.value || preview.value) return
  previewRefused.value = false
  message.value = null
  preview.value = { kind: 'undo', profileId: props.profileSlug, change: { ...change } }
}
function previewCheck(): void {
  if (activeProfile !== props.profileSlug || busy.value || preview.value) return
  previewRefused.value = false
  message.value = null
  preview.value = { kind: 'check', profileId: props.profileSlug }
}
function cancel(): void {
  if (busy.value) return
  preview.value = null
  previewRefused.value = false
  message.value = null
  clearSelection()
  refresh()
}
async function confirm(): Promise<void> {
  const api = bridge.value
  const captured = preview.value
  if (
    !api ||
    !captured ||
    captured.profileId !== props.profileSlug ||
    busy.value ||
    previewRefused.value
  )
    return
  const generation = epoch
  busy.value = true
  message.value = null
  try {
    let result: MethodChangeResult
    if (captured.kind === 'delete')
      result = await api.removeAgentMethod({
        profileId: captured.profileId,
        selection: { ...captured.selection },
      })
    else if (captured.kind === 'undo')
      result = await api.undoAgentMethod({
        profileId: captured.profileId,
        changeId: captured.change.id,
      })
    else
      result = await api.checkInterruptedAgentMethods({
        profileId: captured.profileId,
        confirmed: true,
      })
    if (generation !== epoch) return
    if (!result.ok) {
      message.value = [refusal(result.reason), result.cause].filter(Boolean).join(' ')
      previewRefused.value = true
    } else {
      message.value =
        captured.kind === 'check'
          ? `Check recorded. ${status(result.change)}`
          : status(result.change)
      preview.value = null
      clearSelection()
    }
  } catch (cause) {
    if (generation !== epoch) return
    previewRefused.value = true
    message.value = `BroCrew couldn't confirm the result. ${readableError(cause)}`
  } finally {
    if (generation === epoch) {
      busy.value = false
      void readInventory()
      void readHistory()
    }
  }
}
watch(
  () => props.profileSlug,
  () => {
    epoch++
    activeProfile = props.profileSlug
    clearSelection()
    library.value = null
    history.value = []
    historyNext.value = false
    view.value = 'methods'
    openedChange.value = null
    preview.value = null
    previewRefused.value = false
    busy.value = false
    message.value = null
    void readInventory()
    void readHistory()
  },
  { immediate: true },
)
onBeforeUnmount(() => {
  epoch++
  inventorySequence++
  historySequence++
  bodySequence++
})
// Files change outside the window, so opening the tab reads them again.
watch(
  () => props.active,
  (active) => {
    if (active && !preview.value) refresh()
  },
)
/** A press opens one method and reads it; a second press closes it. */
function toggle(item: MethodLibraryItem): void {
  if (busy.value || preview.value) return
  if (selected.value?.item.key === item.key) clearSelection()
  else void select(item)
}
function showHistory(show: boolean): void {
  if (busy.value) return
  preview.value = null
  openedChange.value = null
  clearSelection()
  view.value = show ? 'history' : 'methods'
}
function toggleChange(id: string): void {
  if (busy.value) return
  preview.value = null
  openedChange.value = openedChange.value === id ? null : id
}
/** The method's text without a first heading that only repeats the row's title. */
const bodyWords = computed(() => {
  const text = body.value?.ok ? body.value.text : ''
  const heading = /^\s*#{1,6}[ \t]+(.*?)[ \t]*(\r?\n|$)/.exec(text)
  const title = selected.value ? titleOf(selected.value.item) : ''
  return heading?.[1] === title ? text.slice(heading[0].length) : text
})
const items = computed(() => {
  const all = library.value?.items ?? []
  return [
    ...all.filter((one) => one.kind !== 'index'),
    ...all.filter((one) => one.kind === 'index'),
  ]
})
function titleOf(item: MethodLibraryItem): string {
  return item.kind === 'index' ? 'Index file' : (item.references[0]?.title ?? item.name)
}
function metaOf(item: MethodLibraryItem): string {
  if (item.kind === 'index') return ''
  if (item.kind === 'missing-reference') return 'File missing'
  const verified = item.references[0]?.verified
  if (!verified) return 'Not in the index'
  const day = shortDay(Date.parse(`${verified}T12:00:00`))
  return `Checked ${day || verified}`
}
function lineOf(item: MethodLibraryItem): string {
  if (item.problem) return problems[item.problem]
  if (item.kind === 'index') return 'What new conversations are told about'
  const when = item.references[0]?.when ?? ''
  return when.charAt(0).toUpperCase() + when.slice(1)
}
function changeTitle(change: MethodChangeSummary): string {
  return `You ${change.operation === 'delete' ? 'deleted' : 'undid a change to'} ${change.target}`
}
const pending = computed(() => history.value.some((one) => one.outcome === 'pending'))
</script>

<template>
  <SheetTab class="saved-methods" data-cy="saved-methods">
    <p v-if="message" role="status" data-cy="methods-message">{{ message }}</p>
    <div v-if="pending || preview?.kind === 'check'" class="notice">
      <template v-if="preview?.kind === 'check'">
        <p>Record the files as they are now? Nothing is restored.</p>
        <button
          type="button"
          class="primary"
          data-cy="method-confirm"
          :disabled="busy || previewRefused"
          @click="confirm"
        >
          Check and record
        </button>
        <button type="button" data-cy="method-cancel" :disabled="busy" @click="cancel">
          Cancel
        </button>
      </template>
      <template v-else>
        <p>A change didn't finish.</p>
        <button
          type="button"
          data-cy="methods-check"
          :disabled="busy || !!preview"
          @click="previewCheck"
        >
          Check
        </button>
      </template>
    </div>

    <template v-if="view === 'history'">
      <h3>Changes</h3>
      <p v-if="historyLoading" class="hint" role="status">Reading change history…</p>
      <div v-if="historyError" class="notice">
        <p role="alert" data-cy="methods-history-error">{{ historyError }}</p>
        <button type="button" @click="refresh">Try again</button>
      </div>
      <template v-if="!historyLoading && !historyError">
        <p v-if="history.length === 0" class="hint">No changes yet.</p>
        <ul class="rows" data-cy="methods-history">
          <SheetEntry
            v-for="change in history"
            :key="change.id"
            :title="changeTitle(change)"
            :meta="shortStamp(change.createdAt)"
            :line="status(change) === 'Done' ? '' : status(change)"
            :open="openedChange === change.id"
            data-cy="method-change"
            @toggle="toggleChange(change.id)"
          >
            <p data-cy="method-change-status">{{ status(change) }}</p>
            <p v-if="change.sourceId" class="hint">
              {{
                sourceDate(change)
                  ? `Undoes the change of ${sourceDate(change)}.`
                  : 'Undoes an earlier change.'
              }}
            </p>
            <p v-if="previewRefused" class="hint">Out of date. Cancel and try again.</p>
            <template v-if="change.canUndo" #actions>
              <template v-if="preview?.kind === 'undo' && preview.change.id === change.id">
                <span>Restore the earlier files?</span>
                <button
                  type="button"
                  class="primary"
                  data-cy="method-confirm"
                  :disabled="busy || previewRefused"
                  @click="confirm"
                >
                  {{ busy ? 'Working…' : 'Undo this change' }}
                </button>
                <button type="button" data-cy="method-cancel" :disabled="busy" @click="cancel">
                  Cancel
                </button>
              </template>
              <button
                v-else
                type="button"
                data-cy="method-undo"
                :disabled="busy || !!preview"
                @click="previewUndo(change)"
              >
                Undo…
              </button>
            </template>
          </SheetEntry>
        </ul>
        <button
          v-if="historyNext"
          type="button"
          data-cy="history-next"
          :disabled="busy || !!preview"
          @click="readHistory(true)"
        >
          Show more
        </button>
      </template>
    </template>

    <template v-else>
      <LoadingCards v-if="inventoryLoading" :count="3" data-cy="methods-loading" />
      <div v-if="inventoryError" class="notice">
        <p role="alert" data-cy="methods-error">{{ inventoryError }}</p>
        <button type="button" data-cy="methods-refresh" :disabled="busy" @click="refresh">
          Try again
        </button>
      </div>
      <template v-if="library && !inventoryLoading">
        <p v-if="library.state === 'missing'" class="hint" data-cy="methods-missing">
          No saved methods yet.
        </p>
        <p v-else-if="library.state === 'unavailable'" role="alert" data-cy="methods-unavailable">
          Couldn't load saved methods.
        </p>
        <template v-else>
          <p v-if="library.indexState === 'absent'" class="hint" data-cy="methods-index-absent">
            There is no index file.
          </p>
          <p v-if="library.indexState === 'problem'" role="alert" data-cy="methods-index-problem">
            Couldn't read the index. Deleting is unavailable.
          </p>
          <p v-if="library.truncated" role="alert" data-cy="methods-truncated">
            This list is incomplete, so you can't delete from it.
          </p>
          <p v-if="library.malformedLines" class="hint">
            Index lines BroCrew couldn't understand: {{ library.malformedLines }}.
          </p>
          <p v-if="library.total === 0" class="hint" data-cy="methods-empty">
            No saved methods yet.
          </p>
          <ul class="rows" data-cy="methods-items">
            <SheetEntry
              v-for="item in items"
              :key="item.key"
              :title="titleOf(item)"
              :meta="metaOf(item)"
              :line="lineOf(item)"
              :open="selected?.item.key === item.key"
              data-cy="methods-item"
              @toggle="toggle(item)"
            >
              <div v-if="selected" class="reading" data-cy="method-reading">
                <p v-if="bodyLoading" class="hint" role="status">Reading method…</p>
                <p v-if="bodyError" role="alert" data-cy="method-body-error">{{ bodyError }}</p>
                <p v-if="selected.item.problem" class="hint">
                  {{ problems[selected.item.problem] }}
                </p>
                <MarkdownWords v-if="body?.ok" data-cy="method-body" :text="bodyWords" />
                <p v-if="staleBody" role="alert" data-cy="method-stale">
                  File changed. Reopen it to delete.
                </p>
              </div>
              <template v-if="selected?.item.canDelete && !selected.truncated" #actions>
                <div
                  v-if="preview?.kind === 'delete'"
                  class="confirm"
                  data-cy="method-confirmation"
                >
                  <p v-if="preview.itemKind === 'index'" data-cy="method-index-warning">
                    Delete the index? Method files stay, but new conversations won't be told of
                    them.
                  </p>
                  <p v-else-if="preview.itemKind === 'missing-reference'">
                    Remove the index lines for this missing file?
                  </p>
                  <p v-else>Delete this method and its index lines?</p>
                  <p v-if="previewRefused" class="hint">Out of date. Cancel and try again.</p>
                  <button
                    type="button"
                    class="danger"
                    data-cy="method-confirm"
                    :disabled="busy || previewRefused"
                    @click="confirm"
                  >
                    {{ busy ? 'Working…' : 'Delete' }}
                  </button>
                  <button type="button" data-cy="method-cancel" :disabled="busy" @click="cancel">
                    Cancel
                  </button>
                </div>
                <button
                  v-else
                  type="button"
                  data-cy="method-delete"
                  :disabled="busy || !!preview || !canDelete"
                  @click="previewDelete"
                >
                  Delete…
                </button>
              </template>
            </SheetEntry>
          </ul>
          <button
            v-if="library.nextOffset !== null"
            type="button"
            data-cy="methods-next"
            :disabled="busy || !!preview || moreLoading"
            @click="readInventory(true)"
          >
            Show more
          </button>
        </template>
      </template>
    </template>

    <template #actions>
      <button
        v-if="view === 'history'"
        type="button"
        class="start"
        data-cy="methods-back"
        @click="showHistory(false)"
      >
        ‹ Back
      </button>
      <button
        v-else
        type="button"
        class="start"
        data-cy="methods-show-history"
        @click="showHistory(true)"
      >
        History
      </button>
    </template>
  </SheetTab>
</template>

<style scoped>
.reading,
.confirm {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: var(--space-4);
}
.confirm {
  flex-direction: row;
  flex-wrap: wrap;
  align-items: center;
}
.confirm p {
  width: 100%;
}
</style>
