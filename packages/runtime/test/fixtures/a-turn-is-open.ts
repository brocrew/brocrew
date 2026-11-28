import type { RuntimeEvent, SessionRef } from '../../src/index'
import { SessionMachine } from '../../src/internal/session-machine'

const REF: SessionRef = { provider: 'claude', sessionId: 'sess_1', cwd: '/tmp/x', rotation: 0 }

/** An active session with a turn open — the state every machine arm starts from. */
export function aTurnIsOpen(): { m: SessionMachine; events: RuntimeEvent[] } {
  const events: RuntimeEvent[] = []
  const m = new SessionMachine((event) => events.push(event))
  m.markStarting()
  m.sessionStarted(REF, 'started')
  m.beginTurn()
  return { m, events }
}
