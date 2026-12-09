import type { BuiltInSkillsContext } from '../runtime'
import { cancelWith } from '../internal/bounded'

export async function registerCodexBuiltInSkills(
  context: BuiltInSkillsContext,
  cwd: string,
  request: (method: 'skills/extraRoots/set' | 'skills/list', params: object) => Promise<unknown>,
  sharedRoot?: string,
): Promise<void> {
  await request('skills/extraRoots/set', {
    extraRoots: [context.root, ...(sharedRoot ? [sharedRoot] : [])],
  })
  // Codex reads the new roots at once.
  await request('skills/list', { cwds: [cwd], forceReload: true })
}

/** The shared-library write may finish after Codex closes. Only a live launch needs its result. */
export async function prepareCodexSkills(
  prepare: (() => Promise<void>) | undefined,
  closed: AbortSignal | undefined,
): Promise<void> {
  if (!prepare || !closed) return prepare?.()
  let awaitingExit!: (reason: unknown) => void
  const ended = new Promise<never>((_, reject) => {
    awaitingExit = reject
  })
  const cancellation = cancelWith(closed, () => awaitingExit(closed.reason))
  const preparing = Promise.resolve().then(() => {
    closed.throwIfAborted()
    return prepare()
  })
  try {
    await Promise.race([ended, preparing])
  } finally {
    cancellation.release()
  }
}
