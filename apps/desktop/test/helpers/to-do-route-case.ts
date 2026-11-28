import { expect, it } from 'vitest'
import type { AppDatabase } from '../../src/main/db/connection'
import type { SessionStore } from '../../src/main/db/session-store'
import type { RuntimeHost } from '../../src/main/runtime/runtime-host'

interface ToDoRouteContext {
  db(): AppDatabase
  store(): SessionStore
  host(): RuntimeHost
  aHelperWithAPiece(): Promise<{ ada: string }>
  aToDo(ada: string, args: Record<string, unknown>): Promise<Record<string, unknown>>
}

/** A to-do whose route cannot be written leaves no question behind in the asker's record. */
export function registerToDoRouteCase(context: ToDoRouteContext): void {
  const { aHelperWithAPiece, aToDo } = context
  it.each([false, true])(
    'records the to-do and its route together (routing write fails: %s)',
    async (fails) => {
      const { ada } = await aHelperWithAPiece()
      if (fails) {
        context.db().exec(`CREATE TEMP TRIGGER reject_action_route BEFORE INSERT ON events
          WHEN NEW.type = 'request_routed'
          BEGIN SELECT RAISE(ABORT, 'fixture refused action route'); END`)
      }
      const action = 'Check the fictional report title.'
      const response = await aToDo(ada, { action }).catch(() => null)
      const events = context.store().events(ada)
      const raised = events.flatMap(({ event }) =>
        event.type === 'question_asked' && event.prompt === action ? [event.requestId] : [],
      )
      const listed = context
        .host()
        .questionsForAPerson()
        .rows.filter((one) => one.action?.text === action)
        .map((one) => one.request.requestId)
      expect(response?.outcome === 'ok').toBe(!fails)
      expect(listed).toHaveLength(fails ? 0 : 1)
      expect(raised).toEqual(listed)
    },
  )
}
