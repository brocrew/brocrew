import { CodexRuntime, codexFolderSignIn } from '@brobot2/runtime/codex'

type Parts = ConstructorParameters<typeof CodexRuntime>

/** A Codex runtime that reads the sign-in in its folder, as the app builds it. */
export function codexOnItsSignIn(factory: Parts[0], authHealth?: Parts[1]): CodexRuntime {
  return new CodexRuntime(factory, authHealth, undefined, codexFolderSignIn)
}
