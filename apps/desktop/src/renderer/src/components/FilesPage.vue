<script setup lang="ts">
/** The list of all shown files on its own page, with its own viewer. */
import { ref } from 'vue'
import type { PersonDocument } from '../../../shared/person-documents'
import { usePersonDocuments } from '../composables/usePersonDocuments'
import { provideShownFiles } from '../composables/useShownFiles'
import type { SessionStore } from '../lib/session-store'
import { SHOWN_FAILURE_SAYS } from '../lib/shown-files'
import CanonicalDocumentOverlay from './CanonicalDocumentOverlay.vue'
import DocumentsList from './DocumentsList.vue'

const props = defineProps<{
  store: Pick<SessionStore, 'readResource' | 'drawResource' | 'revealResource'>
}>()

// Leaving the page takes the viewer with it, so a file read late opens over no other page.
const viewer = ref<InstanceType<typeof CanonicalDocumentOverlay> | null>(null)
const shown = provideShownFiles(
  {
    onReadResource: props.store.readResource,
    onRevealResource: props.store.revealResource,
  },
  viewer,
)
void usePersonDocuments()?.refresh()

/** What a press on its row does. Answers why it led nowhere, or null. */
async function open(file: PersonDocument): Promise<string | null> {
  await shown.open(file)
  const failure = shown.failures.get(file.id)
  if (failure !== undefined) return SHOWN_FAILURE_SAYS[failure]
  return file.opens === 'folder' || viewer.value?.showing?.resourceId === file.id
    ? null
    : SHOWN_FAILURE_SAYS.failed
}
defineExpose({ open })
</script>

<template>
  <section class="files-page bb-conversation-ground" data-cy="files-page" data-chat-theme="light">
    <header class="page-head">
      <h1 class="bb-page-title">Files</h1>
    </header>
    <DocumentsList active />
    <CanonicalDocumentOverlay
      ref="viewer"
      :read="props.store.readResource"
      :draw="props.store.drawResource"
      :reveal="props.store.revealResource"
    />
  </section>
</template>

<style scoped>
.page-head {
  padding: var(--space-12) var(--space-12) 0;
}

.page-head h1 {
  margin: 0;
}

/* The list keeps its look; on a page it starts where the title does. */
:deep(.documents-head),
:deep(.said),
:deep(.documents-results) {
  padding-inline: var(--space-12);
}
</style>
