<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import {
  TOOL_CACHES,
  type CacheClearState,
  type StorageOverview,
  type StorageDirectory,
  type StorageLocation,
  type StoragePartId,
} from '../../../shared/storage'
import {
  storageParts,
  storageError,
  storageSize,
  storageFigure,
  storageEntrySize,
  storageMeasured,
  storageKept,
  STORAGE_KEPT_WHY,
  saidWithTheTime,
  foldersOf,
} from '../lib/storage-words'
import { binWord, platformHere } from '../lib/this-computer'
import AgentOwnFolders from './AgentOwnFolders.vue'
import StorageFolderRow from './StorageFolderRow.vue'
import StorageRevealLink from './StorageRevealLink.vue'
import { readableError } from '../lib/session-record'
import { revealStorageFolder } from '../lib/reveal-storage-folder'
import { useClientApi } from '../client-provider/injection'
import { useProviderNames } from '../composables/useProviderNames'
const client = useClientApi()
const storage = client.storage
const STORAGE_PARTS = storageParts(useProviderNames(client))
const overview = ref<StorageOverview | null>(null)
const earlyFreeBytes = ref<number | null>()
const directory = ref<StorageDirectory | null>(null)
const location = ref<StorageLocation | null>(null)
const loading = ref(false)
const actionBusy = ref(false)
const cacheState = ref<CacheClearState | null>(null)
const acting = computed(
  () =>
    actionBusy.value ||
    cacheState.value?.status === 'clearing' ||
    cacheState.value?.status === 'pending',
)
const message = ref('')
const cacheMessage = ref('')
const notice = computed(() =>
  cacheState.value?.status === 'pending'
    ? 'Still clearing cache…'
    : cacheState.value?.status === 'clearing'
      ? 'Clearing cache…'
      : cacheMessage.value || message.value,
)
const workspaceFolders = ref<StorageDirectory | null>(null)
const toolCaches = ref<StorageDirectory | null>(null)
const toolCacheRows = computed(
  () => toolCaches.value?.entries.filter((entry) => !entry.isLink) ?? [],
)
const toolCachesLoading = ref(false)
/** True until every size this view shows is there; the tool caches are read last. */
const measuring = computed(
  () =>
    loading.value ||
    (toolCachesLoading.value && overview.value !== null && location.value === null),
)
const foldersLoading = ref(false)
const revealWord = /win/i.test(platformHere())
  ? 'Show in Explorer'
  : /mac/i.test(platformHere())
    ? 'Show in Finder'
    : 'Show folder'
let live = true
let request = 0
let folderRequest = 0
let stopCacheWatch: (() => void) | undefined
onUnmounted(() => {
  live = false
  stopCacheWatch?.()
  request++
  folderRequest++
})
const parts = computed(() =>
  [...(overview.value?.parts ?? [])].sort((a, b) => (b.bytes ?? -1) - (a.bytes ?? -1)),
)
const barTotal = computed(() => parts.value.reduce((sum, part) => sum + (part.bytes ?? 0), 0))
const hasMeasurement = computed(() => parts.value.some((part) => part.bytes !== null))
const freeSpaceText = computed(() => {
  const bytes = overview.value ? overview.value.freeBytes : earlyFreeBytes.value
  if (bytes === undefined) return
  return bytes === null ? 'Free space unavailable.' : `${storageSize(bytes)} free on this disk.`
})
const trail = computed(() =>
  location.value ? [STORAGE_PARTS[location.value.part].name, ...location.value.segments] : [],
)
async function measure() {
  const mine = ++request
  location.value = null
  directory.value = null
  loading.value = true
  message.value = ''
  cacheMessage.value = ''
  if (!overview.value) {
    earlyFreeBytes.value = undefined
    void storage
      .freeSpace()
      .catch(() => null)
      .then((bytes) => {
        if (live && mine === request && !overview.value) earlyFreeBytes.value = bytes
      })
  }
  try {
    const result = await storage.measure()
    if (!live || mine !== request) return
    overview.value = result
    if ((result.partial || result.error) && !saidWithTheTime(result)) {
      message.value = result.error
        ? storageError(result.error)
        : 'Some sizes could not be measured.'
    }
    return { request: mine, complete: !result.partial && !result.error }
  } catch (error) {
    if (live && mine === request) message.value = readableError(error)
  } finally {
    if (live && mine === request) loading.value = false
  }
}
async function open(next: StorageLocation) {
  const mine = ++request
  location.value = { part: next.part, segments: [...next.segments] }
  directory.value = null
  loading.value = true
  message.value = ''
  cacheMessage.value = ''
  try {
    const result = await storage.children(next)
    if (!live || mine !== request) return
    directory.value = result
    if (result.partial || result.error)
      message.value = result.error
        ? storageError(result.error)
        : 'Some sizes could not be measured.'
  } catch (error) {
    if (live && mine === request) message.value = readableError(error)
  } finally {
    if (live && mine === request) loading.value = false
  }
}
function reveal(next?: StorageLocation) {
  cacheMessage.value = ''
  return revealStorageFolder(
    () => storage,
    (words) => {
      if (live) message.value = words
    },
    next,
  )
}
function acceptCacheClear(state: CacheClearState | null) {
  if (!live || !state) return
  const previous = cacheState.value
  if (
    previous &&
    (state.id < previous.id ||
      (state.id === previous.id &&
        (previous.status === 'complete' ||
          previous.status === 'failed' ||
          previous.status === state.status ||
          (previous.status === 'pending' && state.status === 'clearing'))))
  )
    return
  cacheState.value = state
  if (state.status === 'failed') cacheMessage.value = storageError(state.error)
  if (state.status === 'complete') void cacheCompleted(state.id)
}
function forgetFolders() {
  folderRequest++
  foldersLoading.value = false
  workspaceFolders.value = null
}
async function cacheCompleted(id: number) {
  forgetFolders()
  const measured = await measure()
  if (
    live &&
    measured?.complete &&
    measured.request === request &&
    cacheState.value?.id === id &&
    cacheState.value.status === 'complete' &&
    !message.value
  )
    message.value = 'Cache cleared.'
}
/** The figures are read again, and then the page says what went, unless that read had more to say. */
async function foldersWent(count: number, bytes: number) {
  forgetFolders()
  await measure()
  if (live && !message.value)
    message.value = `${foldersOf(count)} ${count === 1 ? 'is' : 'are'} in the ${binWord(platformHere())}. Empty it to free ${storageSize(bytes)}.`
}
async function clearCache() {
  actionBusy.value = true
  cacheMessage.value = ''
  try {
    const result = await storage.clearCache()
    if (!live) return
    if (result.ok) acceptCacheClear(result.operation)
    else message.value = storageError(result.error)
  } catch (error) {
    if (live) message.value = readableError(error)
  } finally {
    if (live) actionBusy.value = false
  }
}
async function pruneBackups() {
  actionBusy.value = true
  cacheMessage.value = ''
  const before = overview.value?.partial ? null : partBytes('backups')
  try {
    const result = await storage.pruneBackups()
    if (!live) return
    if (!result.ok) {
      message.value = storageError(result.error)
      return
    }
    forgetFolders()
    const measured = await measure()
    if (!live) return
    const after = partBytes('backups')
    if (!measured?.complete) return
    if (result.removed === 0) message.value = 'No backups were removed.'
    else if (before !== null && after !== null && after < before)
      message.value = `${storageSize(before - after)} freed.`
  } catch (error) {
    if (live) message.value = readableError(error)
  } finally {
    if (live) actionBusy.value = false
  }
}
async function showFolders(event: Event) {
  if (!(event.target as HTMLDetailsElement).open || workspaceFolders.value || foldersLoading.value)
    return
  const mine = ++folderRequest
  foldersLoading.value = true
  try {
    const root = await storage.children({ part: 'workspace', segments: [] })
    const projects = root.entries.find((entry) => entry.name === 'projects' && entry.isDirectory)
    const result = projects
      ? await storage.children({ part: 'workspace', segments: ['projects'] })
      : root
    if (live && mine === folderRequest) {
      workspaceFolders.value = result
      if (result.error || result.partial)
        message.value = result.error
          ? storageError(result.error)
          : 'Some sizes could not be measured.'
    }
  } catch (error) {
    if (live && mine === folderRequest) message.value = readableError(error)
  } finally {
    if (live && mine === folderRequest) foldersLoading.value = false
  }
}
/** Read after BroCrew's own figures, so the page never waits for other tools' folders. */
async function readToolCaches() {
  toolCachesLoading.value = true
  try {
    const result = await storage.children(TOOL_CACHES)
    if (!live) return
    toolCaches.value = result
    // A bound reached already shows as "At least" on the rows, when there are rows.
    if (result.error && (result.error !== 'limit' || !toolCacheRows.value.length))
      message.value = storageError(result.error)
  } catch (error) {
    if (live) message.value = readableError(error)
  } finally {
    toolCachesLoading.value = false
  }
}
function child(base: StorageLocation, name: string): StorageLocation {
  return { part: base.part, segments: [...base.segments, name] }
}
function partBytes(id: StoragePartId): number | null {
  return overview.value?.parts.find((part) => part.id === id)?.bytes ?? null
}
function root(part: StoragePartId): StorageLocation {
  return { part, segments: [] }
}
onMounted(() => {
  void measure().then(readToolCaches)
  stopCacheWatch = storage.watchCacheClear(acceptCacheClear, (error) => {
    if (live) message.value = readableError(error)
  })
})
</script>
<template>
  <div class="storage-page" data-cy="storage-page" :aria-busy="measuring">
    <header class="storage-head">
      <h2>Storage</h2>
      <p>What BroCrew keeps on this computer.</p>
    </header>
    <!-- One line in one place, so that nothing below moves when the last sizes come. -->
    <p
      v-if="measuring"
      class="storage-foot storage-loading"
      role="status"
      data-cy="storage-loading"
    >
      <span class="bb-spinner" aria-hidden="true"></span>Measuring storage…
    </p>
    <p
      v-else-if="overview && hasMeasurement && !location"
      class="storage-foot"
      data-cy="storage-measured"
    >
      {{ storageMeasured(overview, Date.now()) }}
    </p>
    <p v-if="notice" class="storage-alert" role="status" data-cy="storage-message">
      {{ notice }}
    </p>
    <section v-if="overview || freeSpaceText" class="storage-overview">
      <p class="storage-total">
        <template v-if="overview && hasMeasurement">
          {{ overview.partial ? 'BroCrew uses at least' : 'BroCrew uses' }}
          <strong>{{ storageSize(overview.totalBytes, overview.partial) }}.</strong>
        </template>
        <span v-if="freeSpaceText">{{ freeSpaceText }}</span
        ><StorageRevealLink
          class="data-folder"
          :reveal-word="revealWord"
          :label="`${revealWord}: BroCrew data folder`"
          @reveal="reveal()"
        />
      </p>
      <div
        v-if="overview && hasMeasurement"
        class="storage-bar"
        role="img"
        aria-label="Disk use by part, largest first"
      >
        <span
          v-for="part in parts"
          :key="part.id"
          :style="{
            flexGrow: (part.bytes ?? 0) / (barTotal || 1),
            background: STORAGE_PARTS[part.id].colour,
          }"
          :title="`${STORAGE_PARTS[part.id].name}: ${storageFigure(part.bytes, part.partial)}`"
        ></span>
      </div>
      <AgentOwnFolders
        v-if="overview"
        v-show="!location"
        :reveal-word="revealWord"
        @reveal="reveal"
        @gone="foldersWent"
        @failed="message = $event"
      />
    </section>
    <nav v-if="location" class="storage-crumbs" aria-label="Storage location">
      <button type="button" @click="measure">Storage</button
      ><template v-for="(name, index) in trail" :key="index"
        ><span aria-hidden="true">›</span
        ><button
          type="button"
          :aria-current="index === trail.length - 1 ? 'page' : undefined"
          @click="open({ part: location.part, segments: location.segments.slice(0, index) })"
        >
          {{ name }}
        </button></template
      >
    </nav>
    <div v-if="!location && overview" class="storage-parts">
      <section v-for="part in parts" :key="part.id" class="storage-part" :data-part="part.id">
        <div class="storage-row">
          <span
            class="storage-dot"
            :style="{ background: STORAGE_PARTS[part.id].colour }"
            aria-hidden="true"
          ></span>
          <div class="storage-copy">
            <h3>{{ STORAGE_PARTS[part.id].name }}</h3>
            <p>{{ STORAGE_PARTS[part.id].meaning }}</p>
            <p v-if="part.id === 'backups'">
              “Remove old copies” permanently deletes copies no longer needed for recovery.
            </p>
            <p v-if="part.kept" data-cy="storage-kept">{{ storageKept(part.kept) }}</p>
          </div>
          <div class="storage-action">
            <template v-if="part.id === 'backups'"
              ><button
                type="button"
                class="bb-btn"
                :disabled="acting || loading"
                data-cy="storage-prune-backups"
                @click="pruneBackups"
              >
                Remove old copies
              </button></template
            ><button
              v-if="part.id === 'cache'"
              type="button"
              class="bb-btn"
              :disabled="acting || loading"
              data-cy="storage-clear-cache"
              @click="clearCache"
            >
              Clear
            </button>
          </div>
          <strong class="storage-size">{{ storageFigure(part.bytes, part.partial) }}</strong
          ><StorageRevealLink :reveal-word="revealWord" @reveal="reveal(root(part.id))" /><button
            class="drill-arrow"
            type="button"
            :aria-label="`Open ${STORAGE_PARTS[part.id].name}`"
            @click="open(root(part.id))"
          >
            ›
          </button>
        </div>
        <details v-if="part.id === 'workspace'" class="largest-folders" @toggle="showFolders">
          <summary>Largest folders</summary>
          <p v-if="foldersLoading" role="status">Measuring folders…</p>
          <div v-if="workspaceFolders" class="folder-list">
            <StorageFolderRow
              v-for="entry in workspaceFolders.entries"
              :key="entry.name"
              :entry="entry"
              :reveal-word="revealWord"
              opens
              @reveal="reveal(child(workspaceFolders.location, entry.name))"
              @open="open(child(workspaceFolders.location, entry.name))"
            />
            <p v-if="workspaceFolders.smallerCount" class="smaller-items">
              and {{ workspaceFolders.smallerCount }} smaller items,
              {{ storageFigure(workspaceFolders.smallerBytes, workspaceFolders.partial) }}
            </p>
          </div>
        </details>
      </section>
    </div>
    <section
      v-else-if="location && directory"
      class="storage-parts drill-panel"
      data-cy="storage-directory"
    >
      <header class="drill-head">
        <h3>{{ trail.at(-1) }}</h3>
        <span>{{ storageFigure(directory.totalBytes, directory.partial) }}</span>
      </header>
      <div v-for="entry in directory.entries" :key="entry.name" class="drilled-row">
        <svg class="icon" aria-hidden="true">
          <use :href="entry.isDirectory ? '#i-folder' : '#i-file'" /></svg
        ><button
          v-if="entry.isDirectory && !entry.isLink"
          type="button"
          class="folder-name"
          @click="open(child(location, entry.name))"
        >
          {{ entry.name }}</button
        ><span v-else>{{ entry.name }}</span
        ><span v-if="entry.kept" class="entry-kept" data-cy="storage-entry-kept">{{
          STORAGE_KEPT_WHY[entry.kept]
        }}</span
        ><strong>{{ storageEntrySize(entry) }}</strong
        ><StorageRevealLink
          v-if="!entry.isLink && entry.revealable !== false"
          :reveal-word="revealWord"
          @reveal="reveal(child(location, entry.name))"
        /><button
          v-if="entry.isDirectory && !entry.isLink"
          class="drill-arrow"
          type="button"
          :aria-label="`Open ${entry.name}`"
          @click="open(child(location, entry.name))"
        >
          ›
        </button>
      </div>
      <p v-if="directory.smallerCount" class="smaller-items" data-cy="storage-smaller">
        and {{ directory.smallerCount }} smaller items,
        {{ storageFigure(directory.smallerBytes, directory.partial) }}
      </p>
      <p v-else-if="directory.entries.length === 0 && !directory.error" class="smaller-items">
        This folder is empty.
      </p>
    </section>
    <div
      v-if="!location && overview && toolCaches && toolCacheRows.length"
      class="storage-parts"
      data-cy="storage-tool-caches"
    >
      <section class="storage-part">
        <div class="storage-row">
          <div class="storage-copy">
            <h3>{{ STORAGE_PARTS['tool-caches'].name }}</h3>
            <p>{{ STORAGE_PARTS['tool-caches'].meaning }}</p>
          </div>
          <strong class="storage-size">{{
            storageFigure(toolCaches.totalBytes, toolCaches.partial)
          }}</strong>
        </div>
        <div class="largest-folders">
          <div class="folder-list">
            <StorageFolderRow
              v-for="entry in toolCacheRows"
              :key="entry.name"
              :entry="entry"
              :reveal-word="revealWord"
              @reveal="reveal(child(TOOL_CACHES, entry.name))"
            />
          </div>
        </div>
      </section>
    </div>
    <button v-if="!loading && !overview" type="button" class="bb-btn" @click="measure">
      Try again
    </button>
    <p class="storage-foot">File sizes. Excludes links, installs and update downloads.</p>
  </div>
</template>
<style scoped>
.storage-page {
  width: 100%;
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}
.storage-head h2 {
  margin: 0 0 var(--space-3);
  font-size: var(--type-title);
  font-weight: var(--fw-bold);
}
.storage-head p,
.storage-copy p,
.storage-foot {
  margin: 0;
  color: var(--muted);
  font-size: var(--type-small);
  line-height: var(--leading-relaxed);
}
.storage-overview {
  margin: 0;
  padding: var(--space-6);
  border: var(--border-width) solid var(--line);
  border-radius: var(--radius-card);
  background: var(--panel);
  box-shadow: var(--shadow-card);
}
.storage-total {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-3);
  margin: 0 0 var(--space-10);
  font-size: var(--type-body);
}
.storage-total span {
  margin-left: var(--space-3);
  color: var(--muted);
}
.storage-bar {
  display: flex;
  height: 18px;
  width: 100%;
  gap: 2px;
  overflow: hidden;
  border-radius: var(--radius-2xs);
}
.storage-bar span {
  flex-basis: 0;
  min-width: 3px;
}
.storage-parts {
  container-type: inline-size;
  border: var(--border-width) solid var(--line);
  border-radius: var(--radius-card);
  background: var(--panel);
  box-shadow: var(--shadow-card);
  overflow: hidden;
}
.storage-part {
  margin: 0;
}
.storage-part + .storage-part {
  border-top: var(--border-width) solid var(--line);
}
.storage-row {
  display: flex;
  gap: var(--space-12);
  align-items: center;
  padding: var(--space-4) var(--space-6);
  min-height: 60px;
}
.storage-dot {
  width: 10px;
  height: 10px;
  flex: none;
  border-radius: var(--radius-seg-tight);
}
.storage-copy {
  min-width: 0;
  flex: 1;
}
.storage-copy h3 {
  margin: 0 0 var(--space-3);
  font-size: var(--type-body);
  font-weight: var(--fw-semibold);
}
.storage-size {
  font-size: var(--type-body);
  font-weight: var(--fw-semibold);
  min-width: 65px;
  flex: none;
  text-align: right;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
/* Also the links and arrows in the folder rows. */
.storage-page :deep(.storage-open) {
  color: var(--accent-text);
  font-size: var(--type-small);
  white-space: nowrap;
  text-decoration: none;
}
.storage-page :deep(.storage-open:hover) {
  text-decoration: underline;
}
.storage-action {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: var(--space-3);
}
.storage-action .bb-btn {
  font-size: var(--type-small);
  white-space: nowrap;
  min-height: 30px;
  padding: var(--space-4) var(--space-8);
}
.largest-folders {
  margin: 0 var(--space-6) var(--space-6) 34px;
  font-size: var(--type-small);
}
.largest-folders summary {
  cursor: pointer;
  color: var(--accent-text);
  padding-bottom: var(--space-6);
}
.folder-list {
  max-width: 750px;
  border-left: var(--border-width) solid var(--line);
  margin-left: var(--space-3);
  padding-left: var(--space-12);
}
.storage-foot {
  padding-bottom: 0;
}
.data-folder {
  margin-left: auto;
}
.storage-page :deep(.drill-arrow) {
  border: 0;
  background: transparent;
  color: var(--accent-text);
  font: inherit;
  font-size: var(--type-title);
  padding: 0 var(--space-3);
  cursor: pointer;
  line-height: 1;
}
.storage-crumbs {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--space-6);
  padding: var(--space-6) 0;
  font-size: var(--type-small);
}
.storage-crumbs button,
.folder-name {
  border: 0;
  padding: 0;
  color: var(--accent-text);
  background: transparent;
  font: inherit;
  cursor: pointer;
}
.storage-crumbs button[aria-current] {
  color: var(--text);
  font-weight: var(--fw-semibold);
}
.drill-head,
.drilled-row {
  display: flex;
  align-items: center;
  gap: var(--space-10);
  padding: var(--space-8) var(--space-10);
}
.drill-head {
  border-bottom: var(--border-width) solid var(--line);
}
.drill-head h3 {
  margin: 0;
  font-size: var(--type-body);
}
.drill-head span {
  margin-left: auto;
  font-weight: var(--fw-semibold);
}
.drilled-row + .drilled-row {
  border-top: var(--border-width) solid var(--line);
}
.drilled-row .icon {
  width: 18px;
  height: 18px;
  color: var(--muted);
}
.drilled-row strong {
  margin-left: auto;
  font-size: var(--type-small);
  font-weight: var(--fw-semibold);
  font-variant-numeric: tabular-nums;
}
.entry-kept {
  color: var(--muted);
  font-size: var(--type-small);
}
.smaller-items {
  margin: 0;
  padding: var(--space-8) var(--space-10);
  color: var(--muted);
  font-size: var(--type-small);
  border-top: var(--border-width) solid var(--line);
}
.storage-loading {
  display: flex;
  align-items: center;
  gap: var(--space-4);
}
.storage-alert {
  margin: 0;
  color: var(--muted);
  font-size: var(--type-small);
}
.storage-head h2 {
  font-size: var(--type-title, var(--type-body));
}
/* Too narrow for one line: the button goes under the name, so the other columns stay put. */
@container (max-width: 560px) {
  .storage-row {
    flex-wrap: wrap;
    column-gap: var(--space-6);
  }
  .storage-action {
    order: 1;
    flex-basis: 100%;
    align-items: flex-start;
    padding-left: 22px;
  }
  .storage-action:empty {
    display: none;
  }
}
</style>
