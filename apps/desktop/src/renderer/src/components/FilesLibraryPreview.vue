<script setup lang="ts">
import { nextTick, ref, shallowRef, watch } from 'vue'
import type { ResourceReader, ResourceDrawer, ResourceRevealer } from '../lib/opening-a-document'
import FilesLibraryProvenance from './FilesLibraryProvenance.vue'
import type { FilesLibraryController } from '../composables/useFilesLibrary'
import CanonicalDocumentOverlay from './CanonicalDocumentOverlay.vue'

const props = defineProps<{
  library: FilesLibraryController
  workspace: string
  read?: ResourceReader
  draw?: ResourceDrawer
  reveal?: ResourceRevealer
}>()
const viewer = ref<InstanceType<typeof CanonicalDocumentOverlay> | null>(null)
const opener = shallowRef<HTMLElement | null>(null)
watch(
  () => props.library.opened.value,
  async (opened) => {
    if (opened === null) {
      viewer.value?.close()
      return
    }
    opener.value = opened.opener
    await nextTick()
    if (opened.serial === props.library.opened.value?.serial)
      await viewer.value?.open(opened.file.resourceId, opened.file)
  },
)
watch(
  () => props.workspace,
  () => props.library.closePreview(),
)
function preferredFocus(): HTMLElement | null {
  return opener.value?.isConnected ? opener.value : props.library.searchElement.value
}
</script>

<template>
  <CanonicalDocumentOverlay
    ref="viewer"
    :read="props.read"
    :draw="props.draw"
    :reveal="props.reveal"
    :scope="props.workspace"
    descriptive-title
    :return-focus="preferredFocus"
    @close="props.library.closePreview()"
  >
    <template #provenance>
      <FilesLibraryProvenance :library="library" />
    </template>
  </CanonicalDocumentOverlay>
</template>
