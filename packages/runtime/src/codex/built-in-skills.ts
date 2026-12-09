import type { BuiltInSkillsContext } from '../runtime'
import { cancelWith } from '../internal/bounded'
import { BUILT_IN_SKILLS_FAILURE } from '../built-in-skills'

/**
 * A start stops when the skills cannot be prepared. When the provider will not load them, the
 * conversation starts without them.
 */
export async function loadCodexBuiltInSkills(
  context: BuiltInSkillsContext,
  cwd: string,
  request: (method: 'skills/extraRoots/set' | 'skills/list', params: object) => Promise<unknown>,
  sharedRoot: string | undefined,
  prepare: (() => Promise<void>) | undefined,
  closed: AbortSignal | undefined,
): Promise<void> {
  try {
    await prepareCodexSkills(prepare, closed)
  } catch (cause) {
    closed?.throwIfAborted()
    throw new Error(BUILT_IN_SKILLS_FAILURE, { cause })
  }
  try {
    await registerCodexBuiltInSkills(context, cwd, request, sharedRoot)
  } catch (cause) {
    closed?.throwIfAborted()
    console.warn('Codex did not load the built-in skills', cause)
  }
}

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
async function prepareCodexSkills(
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
