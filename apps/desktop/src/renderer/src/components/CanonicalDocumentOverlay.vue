<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue'
import { namesADocument, type PersonDocument } from '../../../shared/person-documents'
import { useClientApi } from '../client-provider/injection'
import OverlayHost from './OverlayHost.vue'
import CanonicalDocumentViewer from './CanonicalDocumentViewer.vue'
import {
  aSurfaceMayOpenADocument,
  type ResourceDrawer,
  type ResourceReader,
  type ResourceRevealer,
} from '../lib/opening-a-document'
import { usePersonDocuments } from '../composables/usePersonDocuments'
import type { ShownFailure } from '../lib/shown-files'
import type { KeptFile, ResourceDrawing, ResourceReading } from '../../../shared/runtime-ipc'

/** Shared by every surface that opens a resource: mount it and call `open`. */
const props = defineProps<{
  /** Absent, `open` does nothing. */
  read?: ResourceReader
  /** Fetches a picture or PDF's bytes after the read; absent, no drawing is fetched. */
  draw?: ResourceDrawer
  /** Show in Finder; absent, the viewer draws no Finder button. */
  reveal?: ResourceRevealer
  /**
   * For a surface reused across conversations without a key: the watch drops the panel when
   * scope changes, and `showing` hides a read that lands after it changed.
   */
  scope?: string
  descriptiveTitle?: boolean
  returnFocus?: () => HTMLElement | null
}>()
const emit = defineEmits<{ close: [] }>()

const reading = ref<{
  scope: string | undefined
  resourceId: string
  result: ResourceReading
  file: KeptFile | null
  /** Null unless the read is a picture or PDF and `draw` was given. */
  drawing: ResourceDrawing | null
} | null>(null)

/** ⚑ Which open is the latest, so an answer that lands after a later press is dropped. */
let opens = 0

const showing = computed(() =>
  reading.value !== null && reading.value.scope === props.scope ? reading.value : null,
)

const documents = usePersonDocuments()
const { sessions } = useClientApi()
/** The document on show; its row may leave the lists while it is open. */
const shown = shallowRef<PersonDocument | null>(null)

watch(
  () => props.scope,
  () => {
    forget()
  },
)

async function open(resourceId: string, file: KeptFile | null = null): Promise<void> {
  const row = documents?.find(resourceId) ?? null
  if (row !== null && row.opens !== 'preview') return documents?.openOutside(row)
  await show(resourceId, file, () => true)
}

/** For a row that says itself why its file could not be read: then nothing is opened. */
async function openOrSay(resourceId: string): Promise<ShownFailure | null> {
  const result = await show(resourceId, null, (read) => read.ok)
  if (result === null || result.ok) return null
  return result.reason === 'gone' || result.reason === 'server-unavailable'
    ? result.reason
    : 'failed'
}

/**
 * Scope is captured before the await, so a late read is not shown on the surface it lands on.
 */
async function show(
  resourceId: string,
  file: KeptFile | null,
  opensOn: (result: ResourceReading) => boolean,
): Promise<ResourceReading | null> {
  const row = documents?.find(resourceId) ?? null
  const read = props.read
  if (!aSurfaceMayOpenADocument(read)) return null
  const scope = props.scope
  const asked = ++opens
  if (documents) documents.opening.value = row?.server ? resourceId : null
  const done = (): void => {
    if (asked === opens && documents) documents.opening.value = null
  }
  let result: ResourceReading
  try {
    result = await read(resourceId)
  } catch (error) {
    done()
    throw error
  }
  if (!opensOn(result)) {
    done()
    return result
  }
  const draw = props.draw
  const drawn =
    result.ok && result.text === null && (result.form === 'image' || result.form === 'pdf')
  const drawing = drawn && draw !== undefined ? await draw(resourceId) : null
  if (asked !== opens) return result
  done()
  // A document whose file is gone leaves the lists as well.
  if (namesADocument(resourceId)) void documents?.refresh()
  shown.value = row
  reading.value = { scope, resourceId, result, file, drawing }
  return result
}

function forget(): void {
  opens++
  reading.value = null
  if (documents) documents.opening.value = null
}

function close(): void {
  forget()
  emit('close')
}
defineExpose({ open, openOrSay, close })
</script>

<template>
  <!-- ⛔ `OverlayHost` owns Esc, the backdrop, the focus trap and giving focus back; nothing here
       re-implements any of it. -->
  <OverlayHost
    v-if="showing"
    :label="
      props.descriptiveTitle
        ? `File: ${showing.file?.title ?? (showing.result.ok ? showing.result.name : 'Kept file')}`
        : 'Document'
    "
    :return-focus="props.returnFocus"
    @close="close"
  >
    <CanonicalDocumentViewer
      class="popup-viewer"
      :resource-id="showing.resourceId"
      :result="showing.result"
      :file="showing.file"
      :title="shown?.title"
      :drawing="showing.drawing"
      :reveal="props.reveal"
      :browse="(id) => sessions.openDocument({ id })"
      @close="close"
      ><template #provenance><slot name="provenance" /></template
    ></CanonicalDocumentViewer>
  </OverlayHost>
</template>

<style scoped>
.popup-viewer {
  --kept-picture-max-height: 72vh;
  --kept-pdf-width: min(900px, 92vw);
  --kept-pdf-height: 76vh;
}
</style>
