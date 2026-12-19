import type { TranscriptEvent } from '../../src/shared/conversation-events'
import { applyEvent, createTranscript, type TranscriptState } from './core-transcript'

const scope = {
  cwd: '/tmp/scratch',
  paths: ['write /tmp/scratch/out.txt'],
  networkHosts: [],
  persistence: 'once' as const,
  amendments: [],
  availableDecisions: ['allow' as const, 'deny' as const],
  underDisclosed: false,
}

function permissionRequest(id = 'req_1'): TranscriptEvent {
  return { type: 'permission_request', id, kind: 'file', action: 'Write', detail: 'out.txt', scope }
}

function question(id = 'ask_1'): TranscriptEvent {
  return {
    type: 'user_input_request',
    id,
    prompt: 'Which database should the importer read?',
    questions: [
      {
        id: 'q1',
        prompt: 'Which database?',
        options: [{ label: 'primary' }, { label: 'replica' }],
      },
    ],
  }
}

export function feed(state: TranscriptState, ...events: TranscriptEvent[]): TranscriptState {
  for (const event of events) applyEvent(state, event)
  return state
}

/** The four sections, all open at once — the shape most of these tests start from. */
export function busySession(): TranscriptState {
  return feed(
    createTranscript(),
    { type: 'user_turn', text: 'do the thing' },
    {
      type: 'plan_update',
      steps: [
        { text: 'read', status: 'done' },
        { text: 'write', status: 'active' },
      ],
    },
    { type: 'tool_call', id: 'call_1', name: 'Task', summary: 'explore the tree' },
    {
      type: 'sub_agent',
      agentId: 'a1',
      phase: 'started',
      parentToolCallId: 'call_1',
      title: 'explore',
    },
    permissionRequest(),
    question(),
  )
}
