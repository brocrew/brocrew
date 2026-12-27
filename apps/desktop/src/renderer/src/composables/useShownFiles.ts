import { onMounted, onUnmounted, provide, reactive, type Ref } from 'vue'
import { useClientApi } from '../client-provider/injection'
import type { ResourceReader, ResourceRevealer } from '../lib/opening-a-document'
import { shownKey, SHOWN_FILES, type ShownFailure, type ShownFile } from '../lib/shown-files'

/** Gives a conversation's answers what a press on a file shown in them does. */
export function provideShownFiles(
  doors: { readonly onReadResource?: ResourceReader; readonly onRevealResource?: ResourceRevealer },
  viewer: Readonly<Ref<{ openOrSay(id: string): Promise<ShownFailure | null> } | null>>,
): void {
  const { sessions } = useClientApi()
  const failures = reactive(new Map<string, ShownFailure>())
  const presses = new Map<string, number>()

  /** Only the latest press on a file says how it went. */
  async function pressed(id: string, go: () => Promise<ShownFailure | null>): Promise<void> {
    const mine = (presses.get(id) ?? 0) + 1
    presses.set(id, mine)
    const failed = await go().catch((): ShownFailure => 'failed')
    if (presses.get(id) !== mine) return
    if (failed === null) failures.delete(id)
    else failures.set(id, failed)
  }

  async function inBrowser(id: string): Promise<ShownFailure | null> {
    const opened = await sessions.openDocument({ id })
    return opened.ok ? null : opened.reason === 'gone' ? 'gone' : 'failed'
  }

  // Back from the file manager, where a missing file may have been put in its place again.
  const lookAgain = (): void => {
    for (const [id, failure] of failures) if (failure === 'gone') failures.delete(id)
  }
  onMounted(() => window.addEventListener('focus', lookAgain))
  onUnmounted(() => window.removeEventListener('focus', lookAgain))

  provide(SHOWN_FILES, {
    get canOpen() {
      return doors.onReadResource !== undefined
    },
    get canReveal() {
      return doors.onRevealResource !== undefined
    },
    failures,
    open: (file: ShownFile) =>
      pressed(shownKey(file), async () =>
        file.opens === 'browser'
          ? inBrowser(shownKey(file))
          : ((await viewer.value?.openOrSay(shownKey(file))) ?? null),
      ),
    reveal: (id) =>
      pressed(id, async () => {
        const said = await doors.onRevealResource?.(id)
        return said === undefined || said.ok ? null : said.reason === 'gone' ? 'gone' : 'failed'
      }),
  })
}
