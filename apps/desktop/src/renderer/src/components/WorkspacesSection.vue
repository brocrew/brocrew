<script setup lang="ts">
import { binWord, fileManagerHere, platformHere } from '../lib/this-computer'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type {
  WorkspaceDeleteVerdict,
  WorkspaceFolderVerdict,
  WorkspaceRow,
  WorkspaceState,
} from '../../../shared/workspaces'
import { sizeWords } from '../../../shared/byte-words'
import { oneReadAtATime } from '../lib/one-read-at-a-time'
import { readableError } from '../lib/session-record'
import { revealStorageFolder } from '../lib/reveal-storage-folder'
import { useClientApi } from '../client-provider/injection'
import type { WorkspacesClient } from '../../../shared/workspaces'

/** The chooser loads on opening; selecting a row exposes its workspace actions. */
const emit = defineEmits<{
  /** ⚑ This window's own workspace was renamed — its footer says the new name at once. */
  renamed: [name: string]
}>()

type Bridge = WorkspacesClient
const client = useClientApi()
const bridge = (): Bridge => client.workspaces
const rows = ref<WorkspaceRow[] | null>(null)
/** ⚑ What the last act said — a refusal, or a warning on something done. */
const said = ref<{ text: string; warn: boolean } | null>(null)
const busy = ref(false)
const selected = ref<string | null>(null)
const chosen = computed(() => rows.value?.find((row) => row.path === selected.value) ?? null)
async function choose(row: WorkspaceRow | null): Promise<void> {
  const key = row?.path ?? 'new'
  if (selected.value === key) {
    closeActions()
    return
  }
  selected.value = key
  making.value = false
  renaming.value = false
  deleting.value = null
  await nextTick()
  section.value?.querySelector<HTMLElement>('.workspace-flyout button:not(:disabled)')?.focus()
}
function closeActions(): void {
  const key = selected.value
  selected.value = null
  making.value = false
  renaming.value = false
  deleting.value = null
  void nextTick(() => {
    const target =
      key === 'new'
        ? section.value?.querySelector<HTMLElement>('[data-cy="workspace-more"]')
        : [...(section.value?.querySelectorAll<HTMLElement>('[data-workspace-path]') ?? [])].find(
            (node) => node.dataset.workspacePath === key,
          )
    target?.focus()
  })
}
function revealWorkspace(): Promise<void> {
  return revealStorageFolder(
    () => client.storage,
    (text) => {
      said.value = { text, warn: true }
    },
  )
}

const STATE_WORD: Readonly<Record<WorkspaceState, string>> = {
  open: 'open',
  closed: 'closed',
  missing: 'not found',
  unknown: 'can’t tell',
}

const thisOne = computed(() => rows.value?.find((row) => row.isThisOne) ?? null)

/** Why the list couldn't be read, said only while there is none to show. */
const unread = ref<string | null>(null)
const refresh = oneReadAtATime(async () => {
  try {
    rows.value = await bridge().list()
  } catch (error) {
    unread.value = readableError(error)
  }
})
const words = computed(
  () =>
    said.value ??
    (rows.value === null && unread.value !== null ? { text: unread.value, warn: true } : null),
)

/** A workspace opens, closes or crashes without a word to this window, so a list in view asks. */
const ASK_AGAIN_MS = 2000
function askAgain(): void {
  if (!busy.value && document.visibilityState === 'visible') void refresh('scheduled')
}
let timer: ReturnType<typeof setInterval> | undefined
onMounted(() => {
  void refresh()
  timer = setInterval(askAgain, ASK_AGAIN_MS)
})
onBeforeUnmount(() => clearInterval(timer))

/** ⚑ One act: busy while it runs, its words shown, the list read again after. */
async function act(
  run: (b: Bridge) => Promise<string | null | { warn: string }>,
): Promise<boolean> {
  const b = bridge()
  if (busy.value) return false
  busy.value = true
  said.value = null
  let ok = false
  try {
    const answer = await run(b)
    if (typeof answer === 'string') said.value = { text: answer, warn: true }
    else {
      ok = true
      if (answer !== null) said.value = { text: answer.warn, warn: false }
    }
  } catch (error) {
    said.value = { text: readableError(error), warn: true }
  } finally {
    busy.value = false
  }
  await refresh()
  return ok
}

function openRow(row: WorkspaceRow): void {
  void act(async (b) => {
    const opened = await b.open(row.path)
    if (!opened.opened) return opened.refusal
    return opened.warning === null ? null : { warn: opened.warning }
  })
}

/* ------------------------------------------------------------------ delete (F092) */

/**
 * 🔴 **F092 · a workspace deleted: its folder to the Trash, its row off the list.** ⚑ Offered on a
 * closed row that is not the one this window runs on; `checkDelete` has the last word, and its
 * refusal is shown as it is. ⚑ The confirmation names everything that goes — the folder, its size,
 * the files its conversations made and its exported conversations — and that it can be put back
 * from the Trash. ⛔ "Move to Trash" is never the default: Cancel takes focus, and Esc cancels.
 */
const mayDelete = (row: WorkspaceRow): boolean => row.state === 'closed' && !row.isThisOne

type ToTrash = Extract<WorkspaceDeleteVerdict, { ok: true }>
const deleting = ref<{ row: WorkspaceRow; verdict: ToTrash } | null>(null)

async function askToDelete(row: WorkspaceRow): Promise<void> {
  const b = bridge()
  if (busy.value) return
  busy.value = true
  said.value = null
  try {
    const verdict = await b.checkDelete(row.path)
    if (!verdict.ok) said.value = { text: verdict.refusal, warn: true }
    else {
      deleting.value = { row, verdict }
      void focusOn('workspace-delete-cancel')
    }
  } catch (error) {
    said.value = { text: readableError(error), warn: true }
  } finally {
    busy.value = false
  }
}

function cancelDelete(): void {
  const row = deleting.value?.row
  deleting.value = null
  if (row !== undefined) void focusOn(`workspace-delete:${row.path}`)
}

async function confirmDelete(): Promise<void> {
  const held = deleting.value
  if (held === null) return
  await act(async (b) => {
    const done = await b.delete(held.verdict.path)
    if (!done.deleted) return done.refusal
    return {
      warn: done.warning === null ? `Moved to the ${bin}.` : `Moved to the ${bin}. ${done.warning}`,
    }
  })
  deleting.value = null
  void focusOn('workspace-more')
}

/** ⚑ What else goes with the folder, in words — only what there is. */
function goesWith(verdict: ToTrash): string | null {
  const parts = [
    ...(verdict.workingFiles > 0
      ? [
          `${verdict.workingFiles} ${verdict.workingFiles === 1 ? 'file' : 'files'} its conversations made`,
        ]
      : []),
    ...(verdict.exports > 0
      ? [`${verdict.exports} exported ${verdict.exports === 1 ? 'conversation' : 'conversations'}`]
      : []),
  ]
  return parts.length === 0 ? null : `It takes ${parts.join(' and ')} with it.`
}

function removeRow(row: WorkspaceRow): void {
  void act(async (b) => {
    const done = await b.remove(row.path)
    return done.done ? null : done.refusal
  })
}

function openAFolder(): void {
  void act(async (b) => {
    const path = await b.chooseFolder()
    if (path === null) return null
    const opened = await b.open(path)
    if (!opened.opened) return opened.refusal
    return opened.warning === null ? null : { warn: opened.warning }
  })
}

/* ------------------------------------------------------------------ a new one */

const making = ref(false)
const newName = ref('')
const newPath = ref('')
/** ⚑ The folder follows the name until the person edits it or picks one. */
const pathEdited = ref(false)
const verdict = ref<WorkspaceFolderVerdict | null>(null)

const section = ref<HTMLElement | null>(null)

/** ⚑ Focus into the form as it opens, and back to the button that opened it as it closes. */
async function focusOn(cy: string): Promise<void> {
  await nextTick()
  section.value?.querySelector<HTMLElement>(`[data-cy="${cy}"]`)?.focus()
}

function startMaking(): void {
  making.value = true
  newName.value = ''
  newPath.value = ''
  pathEdited.value = false
  verdict.value = null
  checkFailed.value = null
  said.value = null
  void focusOn('workspace-new-name')
}

function stopMaking(): void {
  making.value = false
  void focusOn('workspace-new')
}

/** ⚑ A folder suggestion or a check still on its way: nothing is made until both have answered. */
const naming = ref(false)
const checking = ref(false)
/** ⚑ A suggestion or a check that could not be asked, in its own words. */
const checkFailed = ref<string | null>(null)

let named = 0
watch(newName, async (name) => {
  const b = bridge()
  if (pathEdited.value) return
  const asked = ++named
  naming.value = name.trim() !== ''
  try {
    const folder = name.trim() === '' ? '' : await b.folderFor(name.trim())
    if (asked === named && !pathEdited.value) newPath.value = folder
  } catch (error) {
    if (asked === named)
      checkFailed.value = `BroCrew couldn’t suggest a folder: ${readableError(error)}`
  } finally {
    if (asked === named) naming.value = false
  }
})

let checked = 0
watch(newPath, async (path) => {
  const b = bridge()
  verdict.value = null
  checkFailed.value = null
  // ⚑ A path emptied by hand lets the name suggest one again.
  if (path.trim() === '') pathEdited.value = false
  if (b === null || path.trim() === '') return
  const asked = ++checked
  checking.value = true
  try {
    const answer = await b.checkFolder(path.trim(), true)
    if (asked === checked) verdict.value = answer
  } catch (error) {
    if (asked === checked)
      checkFailed.value = `BroCrew couldn’t check this folder: ${readableError(error)}`
  } finally {
    if (asked === checked) checking.value = false
  }
})

async function chooseNewFolder(): Promise<void> {
  const b = bridge()
  if (busy.value) return
  busy.value = true
  try {
    const path = await b.chooseFolder()
    if (path === null) return
    pathEdited.value = true
    newPath.value = path
  } catch (error) {
    checkFailed.value = readableError(error)
  } finally {
    busy.value = false
  }
}

const mayMake = computed(
  () =>
    !busy.value &&
    !naming.value &&
    !checking.value &&
    checkFailed.value === null &&
    newName.value.trim() !== '' &&
    newPath.value.trim() !== '' &&
    verdict.value?.ok !== false,
)

async function make(): Promise<void> {
  if (!mayMake.value) return
  const name = newName.value.trim()
  const path = newPath.value.trim()
  const ok = await act(async (b) => {
    const opened = await b.create({ name, path })
    if (!opened.opened) return opened.refusal
    return opened.warning === null ? null : { warn: opened.warning }
  })
  if (ok) stopMaking()
}

/* ------------------------------------------------------------------ rename */

const renaming = ref(false)
const newTitle = ref('')

function startRenaming(): void {
  renaming.value = true
  newTitle.value = thisOne.value?.name ?? ''
  said.value = null
  void focusOn('workspace-rename-name')
}

function stopRenaming(): void {
  renaming.value = false
  void focusOn('workspace-rename')
}

async function rename(): Promise<void> {
  const row = thisOne.value
  const name = newTitle.value.trim()
  if (row === null || name === '' || busy.value) return
  const ok = await act(async (b) => {
    const done = await b.rename({ path: row.path, name })
    return done.done ? null : done.refusal
  })
  if (ok) {
    stopRenaming()
    // ⚑ The name as main kept it, read back from the list — not the words typed.
    emit('renamed', thisOne.value?.name ?? name)
  }
}

/** ⚑ One Name form serves both: the person's new workspace, or the one they are renaming. */
const mode = computed(() => (making.value ? 'new' : 'rename'))
const formName = computed({
  get: () => (making.value ? newName.value : newTitle.value),
  set: (name) => {
    if (making.value) newName.value = name
    else newTitle.value = name
  },
})
const maySubmit = computed(() =>
  making.value ? mayMake.value : !busy.value && newTitle.value.trim() !== '',
)
const submit = (): Promise<void> => (making.value ? make() : rename())
const closeForm = (): void => (making.value ? stopMaking() : stopRenaming())

/** Where a deleted folder goes, as this computer names it. */
const bin = binWord(platformHere())
</script>

<template>
  <section ref="section" class="workspaces" aria-label="Workspaces" data-cy="workspaces">
    <h3 class="head">Workspaces</h3>

    <ul v-if="rows" class="rows" data-cy="workspaces-list">
      <li v-for="row in rows" :key="row.path" :data-state="row.state" data-cy="workspace-row">
        <button
          type="button"
          class="row"
          :class="{ here: row.isThisOne, selected: selected === row.path }"
          :title="row.path"
          :disabled="busy"
          :aria-current="row.isThisOne ? 'true' : undefined"
          :aria-expanded="selected === row.path"
          :data-workspace-path="row.path"
          data-cy="workspace-open"
          @click="choose(row)"
        >
          <span class="name">{{ row.name }}</span
          ><span class="state" data-cy="workspace-state">{{
            row.isThisOne ? 'this one' : STATE_WORD[row.state]
          }}</span
          ><span aria-hidden="true">›</span>
        </button>
      </li>
    </ul>
    <button
      type="button"
      class="new-or-open"
      :disabled="busy"
      :aria-expanded="selected === 'new'"
      data-cy="workspace-more"
      @click="choose(null)"
    >
      + New or open…
    </button>
    <p
      v-if="words"
      class="said"
      :class="{ warn: words.warn }"
      role="status"
      data-cy="workspaces-said"
    >
      {{ words.text }}
    </p>
    <div
      v-if="selected === 'new' || chosen"
      class="workspace-flyout"
      data-on-white
      data-cy="workspace-flyout"
      role="group"
      :aria-label="chosen ? `${chosen.name} actions` : 'New or open workspace'"
      @keydown.esc.stop="closeActions"
    >
      <h4>{{ chosen?.name ?? 'New or open' }}</h4>
      <p v-if="chosen?.state === 'missing'" class="missing" data-cy="workspace-missing">
        {{ chosen.name }} · Not found — {{ chosen.path }}
      </p>

      <div
        v-if="deleting"
        class="confirm"
        role="alertdialog"
        :aria-label="`Delete ${deleting.row.name}?`"
        data-cy="workspace-delete-confirm"
        @keydown.esc.stop="cancelDelete"
      >
        <p class="ask">
          <strong>Delete {{ deleting.row.name }}?</strong>
        </p>
        <p class="said" data-cy="workspace-delete-what">
          Moves {{ deleting.row.name }} ({{ sizeWords(deleting.verdict.bytes) }},
          {{ deleting.verdict.files }} {{ deleting.verdict.files === 1 ? 'file' : 'files' }}) to the
          {{ bin }}. You can restore it.
        </p>
        <p v-if="goesWith(deleting.verdict)" class="said" data-cy="workspace-delete-with">
          {{ goesWith(deleting.verdict) }}
        </p>
        <p v-if="deleting.verdict.warning" class="said warn" data-cy="workspace-delete-warning">
          {{ deleting.verdict.warning }}
        </p>
        <span class="buttons">
          <button
            type="button"
            class="small bb-button"
            data-cy="workspace-delete-cancel"
            @click="cancelDelete"
          >
            Cancel
          </button>
          <button
            type="button"
            class="small bb-button"
            :disabled="busy"
            data-cy="workspace-delete-yes"
            @click="confirmDelete"
          >
            Move to {{ bin }}
          </button>
        </span>
      </div>

      <form
        v-if="making || renaming"
        :key="mode"
        class="form"
        :data-cy="`workspace-${mode}-form`"
        @submit.prevent="submit"
        @keydown.esc.stop="closeForm"
      >
        <label>
          <span>Name</span>
          <input
            class="bb-input"
            v-model="formName"
            type="text"
            :data-cy="`workspace-${mode}-name`"
          />
        </label>
        <template v-if="making">
          <label>
            <span>Folder</span>
            <span class="folder">
              <input
                class="bb-input"
                v-model="newPath"
                type="text"
                data-cy="workspace-new-path"
                @input="pathEdited = true"
              />
              <button
                type="button"
                class="small bb-button"
                :disabled="busy"
                data-cy="workspace-new-choose"
                @click="chooseNewFolder"
              >
                Choose…
              </button>
            </span>
          </label>
          <p v-if="checkFailed" class="said warn" data-cy="workspace-new-check-failed">
            {{ checkFailed }}
          </p>
          <p
            v-else-if="verdict && (verdict.refusal || verdict.warning)"
            class="said"
            :class="{ warn: verdict.refusal !== null }"
            data-cy="workspace-new-verdict"
          >
            {{ verdict.refusal ?? verdict.warning }}
          </p>
        </template>
        <span class="buttons">
          <button
            type="button"
            class="small bb-button"
            :data-cy="`workspace-${mode}-cancel`"
            @click="closeForm"
          >
            Cancel
          </button>
          <button
            type="submit"
            class="small go bb-button bb-button--primary"
            :disabled="!maySubmit"
            :data-cy="making ? 'workspace-new-make' : 'workspace-rename-save'"
          >
            {{ making ? 'Make and open' : 'Rename' }}
          </button>
        </span>
      </form>

      <div v-else-if="!deleting" class="acts">
        <template v-if="selected === 'new'">
          <button
            type="button"
            class="small bb-button"
            :disabled="busy"
            data-cy="workspace-open-folder"
            @click="openAFolder"
          >
            Open workspace…
          </button>
          <button
            type="button"
            class="small bb-button"
            :disabled="busy"
            data-cy="workspace-new"
            @click="startMaking"
          >
            New workspace…
          </button>
        </template>
        <template v-else-if="chosen?.isThisOne">
          <button
            type="button"
            class="small bb-button"
            :disabled="busy"
            data-cy="workspace-rename"
            @click="startRenaming"
          >
            Rename
          </button>
          <button
            type="button"
            class="small bb-button"
            :disabled="busy"
            data-cy="workspace-reveal"
            @click="revealWorkspace"
          >
            {{ `Show in ${fileManagerHere()}` }}
          </button>
        </template>
        <template v-else-if="chosen">
          <button
            v-if="chosen.state === 'missing'"
            type="button"
            class="small bb-button"
            :disabled="busy"
            data-cy="workspace-remove"
            @click="removeRow(chosen)"
          >
            Remove from list
          </button>
          <button
            v-else
            type="button"
            class="small bb-button"
            :disabled="busy"
            data-cy="workspace-open-selected"
            @click="openRow(chosen)"
          >
            Open
          </button>
          <button
            v-if="mayDelete(chosen)"
            type="button"
            class="small bb-button delete"
            :disabled="busy"
            :data-cy="`workspace-delete:${chosen.path}`"
            :aria-label="`Delete workspace ${chosen.name}…`"
            @click="askToDelete(chosen)"
          >
            Delete…
          </button>
        </template>
      </div>
    </div>
  </section>
</template>

<style scoped>
.workspaces {
  position: relative;
  display: grid;
  gap: var(--space-3);
}

.head {
  margin: 0;
  color: var(--faint);
  font-size: var(--type-caption);
  font-weight: var(--fw-semibold);
  letter-spacing: 0.04em;
  text-transform: uppercase;
}

.rows {
  display: grid;
  margin: 0;
  padding: 0;
  gap: var(--space-1);
  list-style: none;
}

.row {
  display: flex;
  width: 100%;
  align-items: center;
  min-height: var(--control-h);
  justify-content: space-between;
  padding: var(--space-4) var(--space-3);
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-soft);
  font-family: var(--font-sans);
  font-size: var(--type-caption);
  gap: var(--space-3);
  text-align: left;
}

.row:hover:not(:disabled) {
  background: var(--wash-5);
}

.row.here {
  background: var(--wash-2);
  color: var(--text);
}

.row:disabled {
  cursor: default;
}

.name {
  overflow: hidden;
  min-width: 0;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.state {
  flex: 0 0 auto;
  color: var(--faint);
  font-size: var(--type-caption);
}

.delete {
  margin: var(--space-1) 0 var(--space-2) var(--space-3);
}

.confirm {
  display: grid;
  padding: var(--space-6);
  background: var(--danger-bg);
  border: var(--border-width) solid var(--danger-border);
  border-radius: var(--radius-sm);
  gap: var(--space-2);
}

.confirm .ask {
  margin: 0;
  color: var(--text);
  font-size: var(--type-caption);
}

.confirm .said {
  overflow-wrap: anywhere;
}

.missing {
  margin: 0 0 var(--space-1);
  padding: 0 var(--space-3);
  color: var(--muted);
  font-size: var(--type-caption);
  overflow-wrap: anywhere;
}

.said {
  margin: 0;
  color: var(--muted);
  font-size: var(--type-caption);
  line-height: var(--leading-relaxed);
}

.said.warn {
  color: var(--danger-text-notice);
}

.acts,
.buttons {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}

.form {
  display: grid;
  gap: var(--space-3);
}

.form label {
  display: grid;
  color: var(--faint);
  font-size: var(--type-caption);
  gap: var(--space-1);
}

.folder {
  display: flex;
  gap: var(--space-2);
}

input[type='text'] {
  flex: 1;
  font-size: var(--type-small);
}
.rows {
  max-height: 45vh;
  overflow-y: auto;
}
.row {
  cursor: pointer;
}
.row.selected {
  background: var(--wash-5);
}
.new-or-open {
  width: 100%;
  border: 0;
  border-top: var(--border-width) solid var(--line);
  background: transparent;
  color: var(--accent-text);
  font: inherit;
  font-size: var(--type-caption);
  padding: var(--space-4) var(--space-3) 0;
  text-align: left;
  cursor: pointer;
}
.workspace-flyout {
  position: absolute;
  z-index: 30;
  left: calc(100% + var(--space-8));
  bottom: 0;
  width: 260px;
  max-height: calc(100vh - var(--space-24));
  overflow-y: auto;
  padding: var(--space-8);
  border: var(--border-width) solid var(--line-strong);
  border-radius: var(--radius-card);
  background: var(--panel);
  box-shadow: var(--shadow-menu);
  display: grid;
  gap: var(--space-4);
}
.workspace-flyout h4 {
  margin: 0;
  color: var(--faint);
  font: inherit;
  font-weight: var(--fw-semibold);
  overflow-wrap: anywhere;
}
.workspace-flyout .acts {
  display: grid;
  gap: var(--space-3);
}
.workspace-flyout .acts button {
  width: 100%;
  text-align: left;
}
</style>
