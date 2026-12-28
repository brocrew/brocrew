import { readdirSync } from 'node:fs'

export const CODEX_IMPLEMENTATION = [
  'next-turn.ts',
  'codex/codex-runtime.ts',
  'codex/codex-session-settings.ts',
  'codex/runtime-parts/agent-tool-call.ts',
  'codex/runtime-parts/codex-runtime-class.ts',
  'codex/runtime-parts/initial-observations.ts',
  'codex/runtime-parts/launch-credential.ts',
  'codex/runtime-parts/model-catalogue.ts',
  'codex/runtime-parts/notification-scope.ts',
  'codex/runtime-parts/permission-responses.ts',
  'codex/runtime-parts/request-cards.ts',
  'codex/runtime-parts/request-lifecycle.ts',
  'codex/runtime-parts/request-params.ts',
  'codex/runtime-parts/request-preparation.ts',
  'codex/runtime-parts/server-requests.ts',
  'codex/runtime-parts/session-start.ts',
  'codex/runtime-parts/session-views.ts',
  'codex/runtime-parts/tool-approval-details.ts',
  'codex/runtime-parts/tool-outputs.ts',
  'codex/runtime-parts/turn-binding.ts',
  'codex/runtime-parts/turn-ending.ts',
  'codex/codex-transport.ts',
  'codex/runtime-parts/turn-state.ts',
] as const

/** Discover the files checked by the independent implementation inventory. */
export function codexImplementationLeaves(): string[] {
  const leaves = readdirSync(new URL('../../src/codex/runtime-parts/', import.meta.url))
  return [
    'next-turn.ts',
    'codex/codex-runtime.ts',
    'codex/codex-session-settings.ts',
    'codex/codex-transport.ts',
    ...leaves.map((leaf) => `codex/runtime-parts/${leaf}`),
  ].sort()
}
