import type { RevealResult, SessionPathTarget } from '../../../shared/runtime-ipc'
import { basenameOf } from './paths'

const REVEAL_SAYS: Readonly<Record<string, string>> = {
  'no-path': 'This conversation has not said where it works yet.',
  gone: 'That folder is no longer there.',
}

type Reveal = (target: SessionPathTarget) => Promise<RevealResult>

/** Shows a conversation's folder in the file manager. Resolves to what to say when it did not. */
export async function showItsFolder(reveal: Reveal): Promise<string | null> {
  const said = await reveal({ of: 'cwd' }).catch(() => null)
  if (said?.ok) return null
  return (said && REVEAL_SAYS[said.reason]) ?? 'That folder could not be shown.'
}

/** A conversation's folder by name, with what shows it. */
export function folderToShow(cwd: string | undefined, reveal: Reveal | undefined) {
  return cwd && reveal ? { name: basenameOf(cwd) || cwd, show: () => showItsFolder(reveal) } : null
}
