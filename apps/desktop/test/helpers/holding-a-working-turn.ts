import { SessionMachine } from '@brobot2/runtime'
import type { RuntimeEvent } from '@brobot2/runtime'
import type { FakeSessionHandle } from '@brobot2/runtime/testing'
import { AsyncQueue } from '../../../../packages/runtime/src/internal/async-queue'

/** The machine and the queue behind each held handle, so a test can end its turns by hand. */
export const heldTurnControls = new Map<
  FakeSessionHandle,
  { machine: SessionMachine; queue: AsyncQueue<RuntimeEvent> }
>()

/** The production state machine behind a held turn, its event queue, and the status it last said. */
export function aHeldMachine(handle: FakeSessionHandle): {
  queue: AsyncQueue<RuntimeEvent>
  machine: SessionMachine
  status: () => ReturnType<FakeSessionHandle['status']>
} {
  const queue = new AsyncQueue<RuntimeEvent>()
  let current = handle.status()
  const machine = new SessionMachine((event) => {
    if (event.type === 'status') current = event.state
    queue.push(event)
  })
  machine.markStarting()
  machine.sessionStarted(handle.ref, 'started')
  return { queue, machine, status: () => current }
}

/** What a held turn answers to `waitForAPerson`: it waits on the machine until it is released. */
export function answeringAWait(machine: SessionMachine): () => () => void {
  return (): (() => void) => {
    machine.beginWait()
    let held = true
    return () => {
      if (!held) return
      held = false
      machine.endWait()
    }
  }
}

/** What a held turn answers to `close`: end the turn's lifecycle once, then close the handle. */
export function closingAHeldTurn(
  machine: SessionMachine,
  queue: AsyncQueue<RuntimeEvent>,
  handle: FakeSessionHandle,
): () => Promise<void> {
  let closing: Promise<void> | null = null
  return (): Promise<void> =>
    (closing ??= (async () => {
      if (machine.beginClose()) {
        if (machine.hasProviderWork) machine.forceEnd(false)
        machine.closeSession(handle.ref)
        queue.close()
      }
      await handle.close()
    })())
}

/**
 * A provider-faithful turn that stays `working` until its interrupt reaches a terminal.
 *
 * The ordinary Fake turn parks on a permission, and the product correctly refuses an agent trying
 * to answer that person's decision by interrupting it. This instrument changes only that timing:
 * lifecycle still comes from the shared production {@link SessionMachine}, while every task and
 * actor event comes from the real host/tool path under test.
 *
 * `itsWord` is the provider's own word for the turn it was asked to stop: `interrupted` is the
 * stop honoured, `completed` a turn the provider finished anyway, and `never` a turn that is left
 * running. A test that does not need the held turn to answer a wait or an interrupt turns that off.
 */
export function holdingAWorkingTurn(
  handle: FakeSessionHandle,
  itsWord: 'interrupted' | 'completed' | 'never' = 'interrupted',
  options: { answersAWait?: boolean; answersAnInterrupt?: boolean } = {},
): FakeSessionHandle {
  const { answersAWait = true, answersAnInterrupt = true } = options
  const { queue, machine, status } = aHeldMachine(handle)
  const close = closingAHeldTurn(machine, queue, handle)

  const proxy = new Proxy(handle, {
    get(target, property) {
      if (property === 'events') return (): AsyncIterable<RuntimeEvent> => queue
      if (property === 'status') return status
      if (answersAWait && property === 'waitForAPerson') return answeringAWait(machine)
      if (property === 'send') {
        return async (): Promise<void> => {
          if (machine.beginTurn() === null) {
            throw new Error('cannot send: session is not active or a turn is in progress')
          }
        }
      }
      if (answersAnInterrupt && property === 'interrupt') {
        return async (): Promise<void> => {
          machine.requestInterrupt()
          if (itsWord !== 'never') machine.completeTurn(itsWord)
        }
      }
      if (property === 'close') return close
      const value = Reflect.get(target, property, target) as unknown
      return typeof value === 'function' ? (value as () => unknown).bind(target) : value
    },
  })
  heldTurnControls.set(proxy, { machine, queue })
  return proxy
}
