import type { RuntimeEvent, SessionRef } from '@brobot2/runtime'

import { applyEvent, type TranscriptState } from '../lib/core-transcript'

const ref: SessionRef = {
  provider: 'claude',
  sessionId: 'sess-abc',
  cwd: '/tmp/scratch',
  rotation: 0,
}

const scope = {
  cwd: '/tmp/scratch',
  paths: ['write /tmp/scratch/out.txt'],
  networkHosts: [],
  persistence: 'once' as const,
  amendments: [],
  availableDecisions: ['allow' as const, 'deny' as const],
  underDisclosed: false,
}

/** A Write of out.txt asked for in `cwd`; the default is the shared scope's folder. */
function permissionRequest(id = 'req_1', cwd = scope.cwd): RuntimeEvent {
  const asked = cwd === scope.cwd ? scope : { ...scope, cwd, paths: [`write ${cwd}/out.txt`] }
  return {
    type: 'permission_request',
    id,
    kind: 'file',
    action: 'Write',
    detail: 'out.txt',
    scope: asked,
  }
}

function commandPermissionRequest(id: string): RuntimeEvent {
  return {
    type: 'permission_request',
    id,
    kind: 'command',
    action: 'Bash',
    detail: 'run: ls',
    scope,
  }
}

function feed(state: TranscriptState, ...events: RuntimeEvent[]): TranscriptState {
  for (const event of events) applyEvent(state, event)
  return state
}

export { commandPermissionRequest, feed, permissionRequest, ref }
