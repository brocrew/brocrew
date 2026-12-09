<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import OverlayHost from './OverlayHost.vue'
import CanonicalDocumentViewer from './CanonicalDocumentViewer.vue'
import {
  aSurfaceMayOpenADocument,
  type ResourceDrawer,
  type ResourceReader,
  type ResourceRevealer,
} from '../lib/opening-a-document'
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

watch(
  () => props.scope,
  () => {
    opens++
    reading.value = null
  },
)

/**
 * Scope is captured before the await, so a late read is not shown on the surface it lands on.
 */
async function open(resourceId: string, file: KeptFile | null = null): Promise<void> {
  const read = props.read
  if (!aSurfaceMayOpenADocument(read)) return
  const scope = props.scope
  const asked = ++opens
  const result = await read(resourceId)
  const draw = props.draw
  const drawn =
    result.ok && result.text === null && (result.form === 'image' || result.form === 'pdf')
  const drawing = drawn && draw !== undefined ? await draw(resourceId) : null
  if (asked !== opens) return
  reading.value = { scope, resourceId, result, file, drawing }
}

function close(): void {
  opens++
  reading.value = null
  emit('close')
}
defineExpose({ open, close })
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
      :resource-id="showing.resourceId"
      :result="showing.result"
      :file="showing.file"
      :drawing="showing.drawing"
      :reveal="props.reveal"
      @close="close"
      ><template #provenance><slot name="provenance" /></template
    ></CanonicalDocumentViewer>
  </OverlayHost>
</template>
