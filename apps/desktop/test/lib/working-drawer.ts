import { createTranscript } from '../../src/renderer/src/lib/transcript'
import { createWindow } from '../../src/renderer/src/lib/transcript-window'
import { withPaneFacts } from './pane-facts'

/** The drawer's Open tab on a conversation that is working; a test names what it is about. */
export function aWorkingOpenDrawer(over: Record<string, unknown>): Record<string, unknown> {
  return withPaneFacts({
    canOpenInputs: true,
    state: createTranscript(),
    shown: createTranscript(),
    window: createWindow(),
    status: 'working',
    ended: false,
    models: null,
    waiting: 0,
    tab: 'open',
    fit: 'docked',
    facets: { doing: 'working' as const, being: 'live' as const },
    work: null,
    ...over,
  })
}
