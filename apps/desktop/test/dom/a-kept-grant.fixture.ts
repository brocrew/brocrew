import type { TranscriptEvent } from '../../src/shared/conversation-events'
import { applyEvent, type TranscriptState } from '../../src/renderer/src/lib/transcript'

/**
 * One Claude card answered `allow_always`, applied to `state`: the rule `Bash(make build *)` and the
 * project's `.claude/settings.local.json` it was kept in, as the drawer reads them off its control
 * projection.
 */
export function keepAGrant(state: TranscriptState): void {
  const rule = { kind: 'tool' as const, tool: 'Bash', content: 'make build *' }
  applyEvent(state, {
    type: 'permission_request',
    id: 'req_kept',
    kind: 'command',
    action: 'Bash',
    detail: 'make build',
    scope: {
      cwd: '/work/checkout',
      paths: [],
      networkHosts: [],
      persistence: 'always',
      grants: {
        allow_for_session: [rule],
        allow_all_for_session: [{ kind: 'tool', tool: 'Bash' }],
        allow_always: [rule],
        alwaysFile: '/work/checkout/.claude/settings.local.json',
      },
      amendments: [],
      availableDecisions: [
        'allow',
        'allow_for_session',
        'allow_all_for_session',
        'allow_always',
        'deny',
        'cancel',
      ],
      underDisclosed: true,
    },
  } as TranscriptEvent)
  applyEvent(state, {
    type: 'user_decision',
    requestId: 'req_kept',
    outcome: 'allow_always',
    by: { who: 'a-person' },
  } as TranscriptEvent)
}
