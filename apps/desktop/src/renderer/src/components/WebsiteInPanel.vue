<script setup lang="ts">
/**
 * A website in the right panel. Electron's `<webview>` gives it a process of its own, which ends
 * when this goes; what it may do there is said in main (`keepWebsitesApart`).
 */
import { ref, useTemplateRef } from 'vue'
import DocumentViewerFrame from './DocumentViewerFrame.vue'

const props = defineProps<{ address: string }>()
const emit = defineEmits<{ close: [] }>()

interface Page extends HTMLElement {
  loadURL(url: string): Promise<void>
  canGoBack(): boolean
  goBack(): void
}
interface Moved extends Event {
  readonly url: string
  readonly isMainFrame?: boolean
}
interface NotLoaded extends Event {
  readonly errorCode: number
  readonly validatedURL: string
  readonly isMainFrame: boolean
}

const page = useTemplateRef<Page>('page')
const field = useTemplateRef<HTMLInputElement>('field')
/** Where the website is now: its own links lead on. */
const here = ref(props.address)
const written = ref(props.address)
const editingAddress = ref(false)
const canGoBack = ref(false)
const didNotLoad = ref(false)

function isAt(url: string): void {
  if (!editingAddress.value) written.value = url
  here.value = url
  canGoBack.value = page.value?.canGoBack() ?? false
}

function moved({ url, isMainFrame = true }: Moved): void {
  if (!isMainFrame) return
  didNotLoad.value = false
  isAt(url)
}

/** Another page was asked for before this one had loaded. */
const LEFT_FOR_ANOTHER = -3

function notLoaded({ errorCode, validatedURL, isMainFrame }: NotLoaded): void {
  if (!isMainFrame || errorCode === LEFT_FOR_ANOTHER) return
  didNotLoad.value = true
  isAt(validatedURL)
}

function go(): void {
  const address = written.value.trim()
  if (address === '') return
  field.value?.blur()
  // How it ends comes as an event, as for every other page.
  page.value
    ?.loadURL(/^https?:\/\//i.test(address) ? address : `https://${address}`)
    .catch(() => {})
}

function openInBrowser(): void {
  window.open(here.value, '_blank', 'noopener')
}
</script>

<template>
  <DocumentViewerFrame
    fill-container
    data-cy="website"
    :notes="didNotLoad ? [{ text: 'This website didn’t load.', cy: 'website-not-loaded' }] : []"
    @close="emit('close')"
  >
    <template #head>
      <div class="panel-actions">
        <button
          type="button"
          class="panel-action"
          aria-label="Back"
          title="Back"
          data-cy="website-back"
          :disabled="!canGoBack"
          @click="page?.goBack()"
        >
          <svg class="icon back" aria-hidden="true"><use href="#i-arrow" /></svg>
        </button>
      </div>
      <input
        ref="field"
        v-model="written"
        class="bb-input address"
        type="text"
        inputmode="url"
        spellcheck="false"
        aria-label="Address"
        data-cy="website-address"
        @input="editingAddress = true"
        @blur="editingAddress = false"
        @keydown.enter="go"
      />
    </template>
    <template #actions>
      <button
        type="button"
        class="panel-action"
        aria-label="Open in browser"
        title="Open in browser"
        data-cy="website-browser"
        @click="openInBrowser"
      >
        <svg class="icon" aria-hidden="true"><use href="#i-open" /></svg>
      </button>
    </template>
    <component
      :is="'webview'"
      ref="page"
      class="page"
      :class="{ empty: didNotLoad }"
      :src="props.address"
      allowpopups=""
      data-cy="website-page"
      @did-navigate="moved"
      @did-navigate-in-page="moved"
      @did-fail-load="notLoaded"
    />
  </DocumentViewerFrame>
</template>

<style scoped src="./PanelActions.css"></style>

<style scoped>
.address {
  min-width: 0;
  flex: 1;
}

.back {
  transform: rotate(180deg);
}

.panel-action:disabled {
  opacity: 0.45;
}

.page {
  min-height: 0;
  flex: 1;
  /* White in every theme: what a browser puts behind a page that names no colours of its own. */
  background: canvas;
  color-scheme: light;
}

/* The panel's own colour, not a white page, below the line that says so. */
.empty {
  visibility: hidden;
}
</style>
