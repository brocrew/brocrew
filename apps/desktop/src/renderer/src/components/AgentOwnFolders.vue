<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue'
import { sameLocalDay } from '../../../shared/local-time'
import type {
  AgentOwnFolder,
  FolderStayed,
  KeptWhy,
  StorageLocation,
} from '../../../shared/storage'
import { useClientApi } from '../client-provider/injection'
import { useConversationIdentities } from '../composables/useConversationIdentities'
import { useFoldersOnTheirWay } from '../composables/useFoldersOnTheirWay'
import { readableError } from '../lib/session-record'
import {
  STORAGE_KEPT_WHY,
  changedWhen,
  folderStayed,
  foldersOf,
  storageError,
  storageFigure,
  storageSize,
} from '../lib/storage-words'
import { binWord, platformHere } from '../lib/this-computer'
import StorageRevealLink from './StorageRevealLink.vue'
import TrashFoldersDialog from './TrashFoldersDialog.vue'

/** What agents' own folders hold, and the list from which the person picks what goes to the Trash. */
defineProps<{ revealWord: string }>()
const emit = defineEmits<{
  reveal: [location: StorageLocation]
  /** Folders went to the Trash: how many, and what they held. */
  gone: [folders: number, bytes: number]
  failed: [words: string]
}>()

const SHOWN_AT_ONCE = 10
const client = useClientApi()
const { storage } = client
const bin = binWord(platformHere())
const now = Date.now()

const folders = shallowRef<readonly AgentOwnFolder[] | null>(null)
const measuring = ref(false)
const open = ref(false)
const shownCount = ref(SHOWN_AT_ONCE)
const chosen = ref(new Set<string>())
/** What Git said of each folder asked about; one not asked about yet is missing. */
const unsaved = ref(new Map<string, KeptWhy | null>())
const stayed = ref(new Map<string, FolderStayed>())
const asking = ref(false)
const { moving, moved, move: moveToTheTrash, take } = useFoldersOnTheirWay(storage)
let live = true
onUnmounted(() => {
  live = false
})

const sum = (list: readonly AgentOwnFolder[]): number => list.reduce((n, { bytes }) => n + bytes, 0)
const partial = computed(() => folders.value?.some((folder) => folder.partial) ?? false)
const shown = computed(() => (folders.value ?? []).slice(0, shownCount.value))
const beyond = computed(() => (folders.value ?? []).slice(shownCount.value))
const picked = computed(() => (folders.value ?? []).filter(({ id }) => chosen.value.has(id)))
const unchecked = computed(() => picked.value.some(({ id }) => !unsaved.value.has(id)))

const agents = ref(new Map<string, string>())
const identities = useConversationIdentities(
  computed(() => shown.value.flatMap(({ conversations }) => conversations.slice(0, 1))),
  () => client.screen.readConversationIdentities,
  () => undefined,
)
function about({ profile, conversations, changedAt }: AgentOwnFolder): string {
  const title =
    conversations[0] === undefined ? null : identities.value.get(conversations[0])?.title
  const more = conversations.length > 1 ? ` and ${conversations.length - 1} more` : ''
  return [
    profile === null ? null : (agents.value.get(profile) ?? profile),
    title ? title + more : null,
    changedWhen(changedAt, now),
  ]
    .filter((words) => words !== null)
    .join(' · ')
}

async function measure(): Promise<void> {
  measuring.value = true
  try {
    const reply = await storage.ownFolders()
    if (!live) return
    if (reply.ok) {
      folders.value = reply.folders
      // One that is picked stays in view wherever it stands now.
      const last = reply.folders.map(({ id }) => chosen.value.has(id)).lastIndexOf(true)
      shownCount.value = Math.max(shownCount.value, last + 1)
    } else if (reply.error !== 'cancelled') emit('failed', storageError(reply.error))
  } catch (error) {
    if (live) emit('failed', readableError(error))
  } finally {
    measuring.value = false
  }
}

/** Asks about the folders shown and picked, a few at a time, so the first marks come soon. */
async function askGit(): Promise<void> {
  if (asking.value) return
  asking.value = true
  try {
    for (;;) {
      const next = [...picked.value, ...shown.value]
        .map(({ id }) => id)
        .filter((id) => !unsaved.value.has(id))
        .slice(0, SHOWN_AT_ONCE)
      if (!live || !open.value || next.length === 0) return
      const reply = await storage.checkOwnFolders(next).catch(() => null)
      if (reply && !reply.ok && reply.error === 'cancelled') return
      for (const id of next)
        unsaved.value.set(id, reply?.ok ? (reply.unsaved[id] ?? null) : 'unsure')
    }
  } finally {
    asking.value = false
  }
}
watch([open, shown], () => void askGit())

function toggle(id: string): void {
  if (!chosen.value.delete(id)) chosen.value.add(id)
}

const asked = shallowRef<readonly AgentOwnFolder[] | null>(null)
const namesOf = (keep: (folder: AgentOwnFolder) => boolean): string[] =>
  (asked.value ?? []).filter(keep).map(({ name }) => name)
const warnings = computed(() =>
  [
    [STORAGE_KEPT_WHY.unsaved, namesOf(({ id }) => unsaved.value.get(id) === 'unsaved')] as const,
    [STORAGE_KEPT_WHY.unsure, namesOf(({ id }) => unsaved.value.get(id) === 'unsure')] as const,
    ['Changed today', namesOf(({ changedAt }) => sameLocalDay(changedAt, Date.now()))] as const,
  ].filter(([, names]) => names.length > 0),
)

/** The folders this page itself sent on their way; a page opened later has an older list. */
let sent: readonly AgentOwnFolder[] | null = null
async function move(): Promise<void> {
  sent = asked.value
  asked.value = null
  if (sent === null) return
  stayed.value = new Map()
  await moveToTheTrash(sent)
}
async function tellWhatWent(): Promise<void> {
  if (!live || folders.value === null) return
  const result = take()
  if (result === null) return
  const { going, reply } = result
  if ('failed' in reply) return emit('failed', readableError(reply.failed))
  if (!reply.ok) return emit('failed', storageError(reply.error))
  const gone = going.filter(({ id }) => reply.stayed[id] === null)
  for (const { id } of gone) chosen.value.delete(id)
  for (const { id } of going) {
    const why = reply.stayed[id]
    if (why) stayed.value.set(id, why)
  }
  const went = new Set(gone.map(({ id }) => id))
  folders.value = folders.value.filter(({ id }) => !went.has(id))
  if (gone.length > 0) emit('gone', gone.length, sum(gone))
  if (going === sent && !going.some(({ id }) => reply.stayed[id] === 'changed')) return
  // Read anew, so that what the person sees next is what is asked about next.
  await measure()
  unsaved.value = new Map()
  void askGit()
}
watch([moved, folders], () => void tellWhatWent())

async function nameAgents(): Promise<void> {
  try {
    const { identities: known } = await client.agents.agentIdentities()
    agents.value = new Map(known.map(({ slug, displayName }) => [slug, displayName ?? slug]))
  } catch {
    // Each agent goes by the name of its folder.
  }
}

onMounted(async () => {
  await measure()
  if (live && folders.value?.length) await nameAgents()
})
</script>

<template>
  <div v-if="measuring || folders?.length" class="own-folders" data-cy="own-folders">
    <p v-if="folders === null" class="measuring" role="status">
      <span class="bb-spinner" aria-hidden="true"></span>Measuring agents’ folders…
    </p>
    <template v-else>
      <div class="head">
        <p>
          Agents’ own folders hold {{ partial ? 'at least ' : ''
          }}<strong>{{ storageSize(sum(folders), partial) }}.</strong>
        </p>
        <button
          type="button"
          class="bb-button"
          :aria-expanded="open"
          data-cy="own-folders-open"
          @click="open = !open"
        >
          {{ open ? 'Close' : 'Choose what to delete' }}
        </button>
      </div>
      <template v-if="open">
        <p class="quiet">These may hold results you want. Look before you delete.</p>
        <ul class="list">
          <li v-for="folder in shown" :key="folder.id" class="folder" data-cy="own-folder">
            <input
              :id="`own-folder-${folder.id}`"
              type="checkbox"
              :checked="chosen.has(folder.id)"
              :disabled="moving"
              @change="toggle(folder.id)"
            />
            <label :for="`own-folder-${folder.id}`">
              <span class="name"
                >{{ `${folder.name} `
                }}<span
                  v-if="unsaved.get(folder.id)"
                  class="unsaved"
                  data-cy="own-folder-unsaved"
                  >{{ STORAGE_KEPT_WHY[unsaved.get(folder.id)!] }}</span
                ></span
              >
              <span
                v-if="stayed.has(folder.id)"
                class="stayed"
                role="status"
                data-cy="own-folder-stayed"
                >{{ folderStayed(stayed.get(folder.id)!) }}</span
              >
              <span v-else class="quiet">{{ about(folder) }}</span>
            </label>
            <strong class="size">{{ storageFigure(folder.bytes, folder.partial) }}</strong>
            <StorageRevealLink
              :reveal-word="revealWord"
              :label="`${revealWord}: ${folder.name}`"
              @reveal="emit('reveal', folder.location)"
            />
          </li>
        </ul>
        <p v-if="beyond.length > 0" class="quiet more">
          <button type="button" data-cy="own-folders-more" @click="shownCount += SHOWN_AT_ONCE">
            Show {{ Math.min(SHOWN_AT_ONCE, beyond.length) }} more
          </button>
          of {{ beyond.length }}, {{ storageSize(sum(beyond)) }}
        </p>
        <p class="quiet">
          Not listed: loose files, open conversations’ own folders, and copies of a provider’s
          folder.
        </p>
        <div class="foot">
          <button
            type="button"
            class="bb-button danger"
            :disabled="picked.length === 0 || unchecked || moving"
            data-cy="own-folders-move"
            @click="asked = picked"
          >
            Move to {{ bin }}…
          </button>
          <span role="status" data-cy="own-folders-picked">{{
            moving
              ? `Moving to the ${bin}…`
              : unchecked
                ? 'Checking for unsaved work…'
                : picked.length === 0
                  ? 'Nothing chosen'
                  : `${foldersOf(picked.length)}, ${storageSize(sum(picked))}`
          }}</span>
        </div>
      </template>
    </template>
    <TrashFoldersDialog
      v-if="asked"
      :bin="bin"
      :folders="asked.length"
      :size="storageSize(sum(asked))"
      :warnings="warnings"
      @confirm="move"
      @close="asked = null"
    />
  </div>
</template>

<style scoped>
.own-folders {
  display: flex;
  flex-direction: column;
  gap: var(--space-6);
  margin-top: var(--space-10);
  padding-top: var(--space-6);
  border-top: var(--border-width) solid var(--line);
  font-size: var(--type-body);
}
p {
  margin: 0;
}
.quiet,
.measuring {
  color: var(--muted);
  font-size: var(--type-small);
}
.measuring {
  display: flex;
  align-items: center;
  gap: var(--space-4);
}
.head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-4);
}
.list {
  margin: 0;
  padding: 0;
  border: var(--border-width) solid var(--line);
  border-radius: var(--radius-md);
  list-style: none;
}
.folder {
  display: flex;
  align-items: center;
  gap: var(--space-8);
  padding: var(--space-4) var(--space-8);
}
.folder + .folder {
  border-top: var(--border-width) solid var(--line);
}
.folder input {
  flex: none;
  accent-color: var(--accent);
}
.folder label {
  display: grid;
  flex: 1;
  min-width: 0;
  overflow-wrap: anywhere;
}
.name {
  font-weight: var(--fw-semibold);
}
.unsaved {
  margin-left: var(--space-6);
  color: var(--waiting-text);
}
.stayed {
  color: var(--danger-text);
  font-size: var(--type-small);
}
.size {
  flex: none;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.more button {
  padding: 0;
  border: 0;
  background: none;
  color: var(--accent-text);
  font: inherit;
}
/* Stays in view while the list scrolls, down to the edge of the page, past the page's own room. */
.foot {
  position: sticky;
  bottom: calc(-1 * var(--space-12));
  display: flex;
  align-items: center;
  gap: var(--space-8);
  margin: 0 calc(-1 * var(--space-6)) calc(-1 * var(--space-6));
  padding: var(--space-6);
  border-top: var(--border-width) solid var(--line);
  border-radius: 0 0 var(--radius-card) var(--radius-card);
  background: var(--panel);
}
</style>
