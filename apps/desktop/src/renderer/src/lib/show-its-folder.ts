import type { RevealResult, SessionPathTarget } from '../../../shared/runtime-ipc'

const REVEAL_SAYS: Readonly<Record<string, string>> = {
  'no-path': 'This conversation has not said where it works yet.',
  gone: 'That folder is no longer there.',
}

/** Shows a conversation's folder in the file manager. Resolves to what to say when it did not. */
export async function showItsFolder(
  reveal: (target: SessionPathTarget) => Promise<RevealResult>,
): Promise<string | null> {
  const said = await reveal({ of: 'cwd' }).catch(() => null)
  if (said?.ok) return null
  return (said && REVEAL_SAYS[said.reason]) ?? 'That folder could not be shown.'
}
