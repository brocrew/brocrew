import type { Provider } from '@brobot2/shared'
import type { WindowDid } from '../../../shared/asked-of-window'
import { LIBRARY_QUERY_MAX, type LibraryEntry } from '../../../shared/runtime-ipc'
import { useClientApi } from '../client-provider/injection'
import { did, not } from '../lib/window-did'

const AT_MOST = 10
/** Claude Code and Codex name a conversation with one of these, which the search does not read. */
const AN_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

const line = ({ title, preview, provider, cwd, updatedAt, providerSessionId }: LibraryEntry) =>
  `${(title || preview || 'Untitled').slice(0, 120)} (${provider}, ${cwd}, last used ${new Date(updatedAt).toISOString()}, id ${providerSessionId ?? ''})`

/** Brings in a conversation of the provider's own program, as Import in All conversations does. */
export function useOutsideConversations(rereadLibrary: () => Promise<void>) {
  const { sessions } = useClientApi()

  async function bringIn(provider: Provider, providerSessionId: string): Promise<WindowDid> {
    const { outcome, sessionId, note } = await sessions.importUserHomeSession({
      provider,
      providerSessionId,
    })
    if (outcome !== 'imported') return not(note)
    await rereadLibrary()
    return did(`${note} Its id here is ${sessionId ?? 'not known yet'}.`)
  }

  async function called(target: string, provider: Provider | ''): Promise<WindowDid> {
    if (AN_ID.test(target))
      return provider === '' ? not('Say which provider it is from.') : bringIn(provider, target)
    if (target.length > LIBRARY_QUERY_MAX) return not('That name is too long to look for.')
    const { entries, matched } = await sessions.listLibrary({
      query: target,
      filters: { notImported: true, ...(provider && { provider }) },
      limit: AT_MOST,
    })
    const [entry] = entries
    if (!entry?.providerSessionId) return not(`No conversation outside BroCrew fits ${target}.`)
    if (matched === 1) return bringIn(entry.provider, entry.providerSessionId)
    const more = matched - entries.length
    return not(
      [
        `${String(matched)} fit, so none was brought in. Ask the person which one, then give its id and provider:`,
        ...entries.map(line),
        ...(more > 0 ? [`and ${String(more)} more`] : []),
      ].join('\n'),
    )
  }

  return {
    'bring-in-conversation': (asked: { target: string; provider: Provider | '' }) =>
      called(asked.target, asked.provider),
  }
}
