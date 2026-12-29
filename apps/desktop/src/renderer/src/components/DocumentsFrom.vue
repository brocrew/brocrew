<script setup lang="ts">
/** The heading of the files list: a menu that keeps it to the files shown in one conversation. */
import { computed, nextTick, ref, shallowRef, useId } from 'vue'
import { libraryMatches, libraryWords } from '../../../shared/files-library'
import { usePersonDocuments, type ConversationWithFiles } from '../composables/usePersonDocuments'
import SearchBox from './SearchBox.vue'

/** The conversation chosen; null for all of them. */
const chosen = defineModel<string | null>({ required: true })

/** More than fit the menu at once are searched. */
const FITS = 10

const files = usePersonDocuments()
const menuId = useId()
const face = ref<HTMLButtonElement | null>(null)
const menu = ref<HTMLElement | null>(null)
/** Read when the menu opens, so no row moves under the pointer; null while it is closed. */
const offered = shallowRef<readonly ConversationWithFiles[] | null>(null)
const query = ref('')
const found = computed(() => {
  const words = libraryWords(query.value)
  return (offered.value ?? []).filter((one) => libraryMatches([one.name], words))
})
const says = computed(() =>
  chosen.value === null ? null : (files?.addressed(chosen.value) ?? null),
)

async function toggled(event: ToggleEvent): Promise<void> {
  query.value = ''
  offered.value = event.newState === 'open' ? (files?.conversations() ?? []) : null
  if (offered.value === null) return
  await nextTick()
  const search = menu.value?.querySelector('input')
  ;(search ?? menu.value?.querySelector<HTMLElement>('[aria-pressed="true"]'))?.focus()
}
function close(): void {
  menu.value?.hidePopover()
  face.value?.focus()
}
function choose(conversation: string | null): void {
  chosen.value = conversation
  close()
}
/** Taken here while the menu is open: in a conversation Escape would also stop its agent. */
function onEscape(event: KeyboardEvent): void {
  if (offered.value === null) return
  event.preventDefault()
  close()
}
function move(by: number): void {
  const stops = [...(menu.value?.querySelectorAll<HTMLElement>('input, button') ?? [])]
  const at = stops.indexOf(document.activeElement as HTMLElement)
  stops[Math.min(Math.max(at + by, 0), stops.length - 1)]?.focus()
}
function chooseFound(event: KeyboardEvent): void {
  const first = found.value[0]
  if (event.isComposing || query.value.trim() === '' || !first) return
  // The heading has the keyboard next, and would take the same press to open the menu again.
  event.preventDefault()
  choose(first.id)
}
</script>

<template>
  <div class="documents-from" @keydown.esc="onEscape">
    <button
      ref="face"
      type="button"
      class="face"
      :popovertarget="menuId"
      aria-haspopup="dialog"
      :title="says ?? undefined"
      :style="{ anchorName: `--${menuId}` }"
      data-cy="documents-heading"
    >
      <span>From </span><strong>{{ says ?? 'all conversations' }}</strong>
      <svg class="icon" aria-hidden="true"><use href="#i-chevron" /></svg>
    </button>
    <div
      :id="menuId"
      ref="menu"
      class="bb-menu menu"
      popover="auto"
      role="dialog"
      tabindex="-1"
      aria-label="Show files from"
      :style="{ positionAnchor: `--${menuId}` }"
      data-cy="documents-from"
      @toggle="toggled"
      @keydown.down.prevent="move(1)"
      @keydown.up.prevent="move(-1)"
    >
      <template v-if="offered">
        <SearchBox v-if="offered.length > FITS" class="search">
          <input
            v-model="query"
            type="search"
            placeholder="Search conversations…"
            aria-label="Search conversations"
            data-cy="documents-from-search"
            @keydown.enter="chooseFound"
          />
        </SearchBox>
        <button
          type="button"
          class="bb-menu-item all"
          :aria-pressed="chosen === null"
          data-cy="documents-from-all"
          @click="choose(null)"
        >
          <svg v-if="chosen === null" class="icon" aria-hidden="true"><use href="#i-check" /></svg>
          <span>All conversations</span>
        </button>
        <div class="rows">
          <button
            v-for="one in found"
            :key="one.id"
            type="button"
            class="bb-menu-item"
            :aria-pressed="chosen === one.id"
            :title="one.name"
            :data-conversation="one.id"
            data-cy="documents-from-one"
            @click="choose(one.id)"
          >
            <svg v-if="chosen === one.id" class="icon" aria-hidden="true">
              <use href="#i-check" />
            </svg>
            <span>{{ one.name }}</span>
          </button>
        </div>
        <p v-if="found.length === 0 && query" class="none" role="status">
          No conversation matches.
        </p>
      </template>
    </div>
  </div>
</template>

<style scoped>
.documents-from {
  min-width: 0;
}
.face {
  display: flex;
  max-width: 100%;
  align-items: center;
  padding: var(--space-3) var(--space-5);
  border: var(--border-width) solid var(--line-strong);
  border-radius: var(--radius-sm);
  background: var(--panel-2);
  color: var(--muted);
  cursor: pointer;
  font: inherit;
  gap: var(--space-3);
}
.face strong {
  overflow: hidden;
  color: var(--text);
  font-weight: var(--fw-medium);
  text-overflow: ellipsis;
  white-space: nowrap;
}
.face .icon {
  width: 12px;
  height: 12px;
  flex: none;
  transform: rotate(90deg);
}
.menu {
  position: fixed;
  width: max-content;
  min-width: 268px;
  max-width: min(26rem, 100%);
  max-height: min(26rem, 100%);
  margin: var(--space-2) 0;
  inset: auto;
  font-size: var(--type-body);
  position-area: block-end span-inline-end;
}
.menu:popover-open {
  display: flex;
  flex-direction: column;
}
/* A row out of sight has no width of its own to give the menu. */
.menu:has(.search) {
  width: 26rem;
}
.search {
  flex: none;
  margin-bottom: var(--space-3);
}
.rows {
  min-height: 0;
  overflow: auto;
}
.rows .bb-menu-item {
  content-visibility: auto;
  contain-intrinsic-block-size: auto var(--control-h);
}
.menu .all {
  flex: none;
}
.bb-menu-item span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.bb-menu-item .icon {
  width: 14px;
  height: 14px;
  flex: none;
}
.bb-menu-item[aria-pressed='true'] {
  color: var(--accent-text);
}
/* Its title stands where that of the chosen one does, after the check mark. */
.bb-menu-item[aria-pressed='false'] {
  padding-left: calc(var(--space-4) * 2 + 14px);
}
.none {
  margin: 0;
  padding: var(--space-4);
  color: var(--muted);
  font-size: var(--type-small);
}
</style>
