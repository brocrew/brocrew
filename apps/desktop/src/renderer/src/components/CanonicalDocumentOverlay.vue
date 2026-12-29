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
}>()

const { showing, now, renew, pressed, open, openOrSay, close } = useOpenDocument(props)
const here = inject(SHOWN_FILES, null)

defineExpose({ open, openOrSay, pressed, showing })
</script>

<template>
  <!-- ⛔ `OverlayHost` owns Esc, the backdrop, the focus trap and giving focus back; nothing here
       re-implements any of it. -->
  <OverlayHost v-if="showing" label="Document" @close="close">
    <CanonicalDocumentViewer
      class="popup-viewer"
      :resource-id="showing.resourceId"
      :result="showing.result"
      :file="showing.file"
      :title="showing.title"
      :drawing="showing.drawing"
      :reveal="props.reveal"
      :browse="here?.openInBrowser"
      :now="now"
      @renew="renew"
      @close="close"
    />
  </OverlayHost>
</template>

<style scoped>
.popup-viewer {
  --kept-picture-max-height: 72vh;
  --kept-pdf-width: min(900px, 92vw);
  --kept-pdf-height: 76vh;
}
</style>
