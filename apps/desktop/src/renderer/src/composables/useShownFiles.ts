import { inject, onMounted, onUnmounted, provide, reactive, ref, type Ref } from 'vue'
import { useClientApi } from '../client-provider/injection'
import {
  afterAMoment,
  wasAway,
  type ResourceReader,
  type ResourceRevealer,
} from '../lib/opening-a-document'
import {
  isForTheAgent,
  OPENS_BESIDE,
  SHOWN_FILES,
  type ShownFailure,
  type ShownFilesHere,
} from '../lib/shown-files'
import { usePersonDocuments } from './usePersonDocuments'

/** Gives a conversation's answers and lists what a press on a file an agent showed does. */
export function provideShownFiles(
  doors: {
    readonly onReadResource?: ResourceReader
    readonly onRevealResource?: ResourceRevealer
    /** The conversation the files are shown in; none on the Files page. */
    readonly record?: { readonly sessionId: string }
  },
  viewer: Readonly<
    Ref<{ openOrSay(id: string, title: string): Promise<ShownFailure | null> } | null>
  >,
): ShownFilesHere {
  const { sessions } = useClientApi()
  const documents = usePersonDocuments()
  const openBeside = inject(OPENS_BESIDE, null)
  const failures = reactive(new Map<string, ShownFailure>())
  const presses = new Map<string, number>()
  const opening = ref<string | null>(null)

  /** Only the latest press on a file says how it went. */
  async function pressed(id: string, go: () => Promise<ShownFailure | null>): Promise<void> {
    const mine = (presses.get(id) ?? 0) + 1
    presses.set(id, mine)
    opening.value = id
    const failed = await go().catch((): ShownFailure => 'failed')
    if (presses.get(id) !== mine) return
    if (opening.value === id) opening.value = null
    if (failed === null) failures.delete(id)
    else failures.set(id, failed)
  }

  async function openInBrowser(id: string): Promise<ShownFailure | null> {
    const ask = () => sessions.openDocument({ id }).catch(() => null)
    let opened = await ask()
    if (opened !== null && wasAway(opened)) opened = await afterAMoment(ask)
    if (opened === null) return 'failed'
    return opened.ok ? null : opened.reason === 'gone' ? 'gone' : 'failed'
  }

  async function inItsFolder(id: string): Promise<ShownFailure | null> {
    const at = Date.now()
    const reveal = doors.onRevealResource
    let said = await reveal?.(id)
    if (reveal && said && wasAway(said)) said = await afterAMoment(() => reveal(id))
    if (
      said?.ok &&
      documents?.documents.value?.some((file) => file.id === id && file.opens === 'folder')
    )
      documents.attention.opened(id, at)
    return said === undefined || said.ok ? null : said.reason === 'gone' ? 'gone' : 'failed'
  }

  // Back in the app: a missing file may have been put in its place again, or may be read by now.
  const lookAgain = (): void => {
    for (const [id, failure] of failures) if (isForTheAgent(failure)) failures.delete(id)
  }
  onMounted(() => window.addEventListener('focus', lookAgain))
  onUnmounted(() => window.removeEventListener('focus', lookAgain))

  const here: ShownFilesHere = {
    get canOpen() {
      return openBeside !== null || doors.onReadResource !== undefined
    },
    beside: openBeside !== null,
    get canReveal() {
      return doors.onRevealResource !== undefined
    },
    failures,
    get opening() {
      return opening.value
    },
    open: ({ id, title, opens, path }) =>
      pressed(id, async () => {
        if (openBeside !== null)
          return path === undefined || doors.record === undefined
            ? 'failed'
            : openBeside({ conversation: doors.record.sessionId, path })
        if (opens === 'folder') return inItsFolder(id)
        const failed = (await viewer.value?.openOrSay(id, title)) ?? null
        // Opened, it may have changed since the lists were read; one that failed keeps its row.
        if (failed === null) void documents?.refresh()
        return failed
      }),
    reveal: (id) => pressed(id, () => inItsFolder(id)),
    openInBrowser,
  }
  provide(SHOWN_FILES, here)
  return here
}
