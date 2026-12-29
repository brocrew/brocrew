import type { AskedOfWindow, CHANGES, WindowDid } from '../../../shared/asked-of-window'
import type { ExportKind } from '../../../shared/runtime-ipc'
import { useClientApi } from '../client-provider/injection'
import { restoredSays, useBundleImport } from '../lib/bundle-import'
import type { ResolveMessageLink } from '../lib/message-links'
import { conversationCalled, did, not } from '../lib/window-did'

type FileChange = Omit<Extract<AskedOfWindow, { kind: (typeof CHANGES)[number] }>, 'kind'>

/** What Search and All conversations do to write a conversation to a file and bring one back. */
export function useConversationFiles({
  resolveLink,
  rereadLibrary,
}: {
  readonly resolveLink: ResolveMessageLink
  /** Reads All conversations again where it is open. */
  readonly rereadLibrary: () => Promise<void>
}) {
  const client = useClientApi()

  async function exported(target: string, exportKind: ExportKind): Promise<WindowDid> {
    const found = await conversationCalled(resolveLink, target)
    if ('done' in found) return found
    if (!('sessionId' in found.opens)) return not('That is an agent, not a conversation.')
    const { sessionId } = found.opens
    const { path, note } = await client.sessions.exportSession({ sessionId, exportKind })
    return did(`${found.title ?? target} is exported to ${path}\n${note}`)
  }

  async function imported({ target }: FileChange): Promise<WindowDid> {
    const { bundlePath, restored, restoreBundle } = useBundleImport(client, rereadLibrary)
    bundlePath.value = target
    await restoreBundle()
    const result = restored.value
    if (result === null) return not('That file was not read.')
    const says = restoredSays(result)
    if (!result.ok) return not(says)
    return { done: !result.already, says: `${says} Its id is ${result.sessionId}.` }
  }

  return {
    'export-conversation': ({ target }: FileChange) => exported(target, 'bundle'),
    'export-provider-file': ({ target }: FileChange) => exported(target, 'native'),
    'import-conversation': imported,
  }
}
