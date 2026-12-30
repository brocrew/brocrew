import { computed, onMounted, onUnmounted, type Ref } from 'vue'
import { useClientApi } from '../client-provider/injection'
import type CanonicalDocumentOverlay from '../components/CanonicalDocumentOverlay.vue'
import type FilesPage from '../components/FilesPage.vue'
import type SessionLibrary from '../components/SessionLibrary.vue'
import type { AgentStore } from '../lib/agent-store'
import { restoreConversation } from '../lib/archive-and-delete'
import type { ModelLists } from '../lib/model-lists'
import type { ResourceReader } from '../lib/opening-a-document'
import type { ProfileSection } from '../lib/overlay-store'
import type { PersonsQueue } from '../lib/persons-queue'
import type { SessionStore } from '../lib/session-store'
import { theUntouchedForm } from '../lib/start-as-the-form-does'
import { waitingLines, type WaitingLine } from '../lib/waiting-lines'
import { whatThePersonSees } from '../lib/what-is-on-screen'
import { byTheirTitles } from '../lib/window-did'
import { useAskedOfWindow } from './useAskedOfWindow'
import { useAssistantConversation } from './useAssistantConversation'
import { useFilesForPerson } from './useFilesForPerson'
import type { PersonDocuments } from './usePersonDocuments'
import type { useRuntimeAttention } from './useRuntimeAttention'
import type { useRuntimeConversations } from './useRuntimeConversations'
import type { useRuntimeNavigation } from './useRuntimeNavigation'
import type { useRuntimeQueueActions } from './useRuntimeQueueActions'
import type { useSurface } from './useSurface'
import { useWhoCalledWhom } from './useWhoCalledWhom'

type AskedOfWindowOptions = Parameters<typeof useAskedOfWindow>[0]

/**
 * The person's assistant in this window: its conversation, what it is told of the screen, and what
 * it does here for the person. It acts through what the window's own presses call.
 */
export function useAssistantInWindow({
  store,
  agentStore,
  persons,
  attention: { homeNeedsYou, waitingHere },
  conversations,
  modelLists,
  personDocuments,
  library,
  filesPage,
  keptFile,
  place,
  onScreenNow,
  linkedHistory,
  agentHeadingFor,
  openProfile,
  goToPage,
  goToCard,
  goToTheWork,
  showPanel,
  star,
  resolveMessageLink,
  pressMessageLink,
  readIdentities,
  readResource,
}: {
  store: SessionStore
  agentStore: AgentStore
  persons: PersonsQueue
  attention: Pick<ReturnType<typeof useRuntimeAttention>, 'homeNeedsYou' | 'waitingHere'>
  conversations: Pick<
    ReturnType<typeof useRuntimeConversations>,
    'archive' | 'drafts' | 'frontDoorApproval' | 'startForThePerson' | 'stopIt' | 'submitTo'
  >
  modelLists: ModelLists
  personDocuments: PersonDocuments
  library: Readonly<Ref<InstanceType<typeof SessionLibrary> | null>>
  filesPage: Readonly<Ref<InstanceType<typeof FilesPage> | null>>
  keptFile: Readonly<Ref<InstanceType<typeof CanonicalDocumentOverlay> | null>>
  onScreenNow: Readonly<Ref<string | null>>
  agentHeadingFor: (profileSlug: string) => string
  openProfile: (profileSlug: string, section: ProfileSection) => void
  star: AskedOfWindowOptions['conversations']['star']
  resolveMessageLink: AskedOfWindowOptions['resolveLink']
  readIdentities: Parameters<typeof byTheirTitles>[1]
  readResource: ResourceReader
} & Pick<AskedOfWindowOptions, 'goToPage' | 'showPanel'> &
  Pick<ReturnType<typeof useSurface>, 'place'> &
  Pick<ReturnType<typeof useRuntimeNavigation>, 'linkedHistory' | 'pressMessageLink'> &
  Pick<ReturnType<typeof useRuntimeQueueActions>, 'goToCard' | 'goToTheWork'>) {
  const client = useClientApi()
  const waiting = computed(() =>
    waitingLines(persons, agentStore.identities.value, waitingHere.value, agentHeadingFor),
  )

  const listed = () => useWhoCalledWhom().listedConversations.value ?? []
  const assistant = useAssistantConversation({
    runtime: () => client.screen,
    store,
    drafts: conversations.drafts,
    submitTo: (sessionId, text, intent, onScreen) =>
      conversations.submitTo(sessionId, text, intent, [], undefined, onScreen),
    stopIt: conversations.stopIt,
    marked: () => agentStore.identities.value?.assistant?.conversation ?? null,
    moved: () => agentStore.load(),
    onScreen: () =>
      whatThePersonSees({
        place: place.value,
        conversation: onScreenNow.value,
        archived: linkedHistory.value,
        listed: listed(),
      }),
  })
  const nameIn = (id: string | null) => listed().find((row) => row.sessionId === id)?.label
  const assistantName = computed(() => nameIn(assistant.sessionId.value) ?? 'Assistant')

  async function openWaiting({ opens }: WaitingLine): Promise<boolean> {
    if ('settingsOf' in opens) {
      openProfile(opens.settingsOf, 'settings')
      return true
    }
    const { sessionId, requestId } = opens
    if (requestId !== undefined) return goToCard(sessionId, { kind: 'question', requestId })
    await goToTheWork(sessionId)
    return onScreenNow.value === sessionId
  }

  const doInWindow = useAskedOfWindow({
    persons,
    waiting,
    readWhole: () =>
      persons.looked.value &&
      !homeNeedsYou.value.unread &&
      waiting.value.length >= homeNeedsYou.value.total,
    openWaiting,
    resolveLink: byTheirTitles(resolveMessageLink, readIdentities),
    pressLink: pressMessageLink,
    goToPage,
    showPanel,
    files: useFilesForPerson({
      documents: personDocuments,
      goToFiles: () => goToPage('files'),
      filesPage,
      keptFile,
      read: readResource,
    }),
    agents: () => agentStore.identities.value?.identities ?? null,
    drafts: conversations.drafts,
    queueMessage: (input) => client.sessions.queueMessage(input),
    startAs: async (profileId, words, passedOnBy) => {
      const form = await theUntouchedForm(
        modelLists,
        profileId,
        conversations.frontDoorApproval.value,
      )
      return 'why' in form
        ? { is: 'not-started', why: form.why }
        : conversations.startForThePerson({ ...form.starts, passedOnBy }, words)
    },
    conversations: {
      archive: conversations.archive,
      restore: async (sessionId) => {
        const outcome = await restoreConversation(client.sessions, sessionId)
        if (outcome.done) library.value?.reread()
        return outcome
      },
      star,
    },
    rereadLibrary: async () => library.value?.reread(),
    controls: { store, lists: modelLists, onScreen: () => onScreenNow.value },
    nameIn,
    passedOn: (to, words) =>
      (assistant.passedOn.value = [...assistant.passedOn.value, { to, words }]),
  })

  let stopHearingAsks: (() => void) | undefined
  onMounted(() => {
    stopHearingAsks = client.desktop.onAskedOfWindow?.(doInWindow)
  })
  onUnmounted(() => stopHearingAsks?.())

  return { assistant, assistantName }
}
