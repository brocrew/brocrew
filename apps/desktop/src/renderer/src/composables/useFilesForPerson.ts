import { nextTick, type Ref } from 'vue'
import type { PersonDocument } from '../../../shared/person-documents'
import type CanonicalDocumentOverlay from '../components/CanonicalDocumentOverlay.vue'
import type FilesPage from '../components/FilesPage.vue'
import type { ResourceReader } from '../lib/opening-a-document'
import { SHOWN_FAILURE_SAYS } from '../lib/shown-files'
import type { PersonDocuments } from './usePersonDocuments'

/** Opens a file for the person where their own press would: under Files, or one kept with work. */
export function useFilesForPerson({
  documents,
  goToFiles,
  filesPage,
  keptFile,
  read,
}: {
  documents: PersonDocuments
  goToFiles: () => void
  filesPage: Readonly<Ref<InstanceType<typeof FilesPage> | null>>
  keptFile: Readonly<Ref<InstanceType<typeof CanonicalDocumentOverlay> | null>>
  read: ResourceReader
}) {
  return {
    async listed(): Promise<readonly PersonDocument[] | null> {
      await documents.refresh()
      return documents.failed.value ? null : documents.documents.value
    },
    async openListed(file: PersonDocument): Promise<string | null> {
      goToFiles()
      await nextTick()
      return filesPage.value ? filesPage.value.open(file) : SHOWN_FAILURE_SAYS.failed
    },
    async keptName(id: string): Promise<string | null> {
      const reading = await read(id).catch(() => null)
      return reading?.ok ? reading.name : null
    },
    async openKept(id: string): Promise<boolean> {
      await keptFile.value?.open(id)
      return keptFile.value?.showing?.resourceId === id
    },
  }
}
