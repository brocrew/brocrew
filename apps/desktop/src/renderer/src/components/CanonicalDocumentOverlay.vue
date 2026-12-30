<script setup lang="ts">
import { inject } from 'vue'
import { useOpenDocument } from '../composables/useOpenDocument'
import { SHOWN_FILES } from '../lib/shown-files'
import OverlayHost from './OverlayHost.vue'
import CanonicalDocumentViewer from './CanonicalDocumentViewer.vue'
import type { ResourceDrawer, ResourceReader, ResourceRevealer } from '../lib/opening-a-document'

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

const { showing, open, openOrSay, close: clear } = useOpenDocument(props)
const here = inject(SHOWN_FILES, null)

function close(): void {
  clear()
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
      :title="showing.title"
      :drawing="showing.drawing"
      :reveal="props.reveal"
      :browse="here?.openInBrowser"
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
