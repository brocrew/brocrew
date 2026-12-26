import { ipcRenderer, type IpcRendererEvent } from 'electron'
import {
  RUNTIME_COMMAND_CHANNEL,
  type RuntimeCommand,
  type RuntimeCommandKind,
  type RuntimeCommandResult,
} from '../shared/runtime-ipc'

/** What main has said since the page last heard it, in the order it came. */
const arrived: (() => void)[] = []
const { port1: afterTheRest, port2: knock } = new MessageChannel()
afterTheRest.addEventListener('message', tellThePage)
afterTheRest.start()

/**
 * The page draws once after each task it runs. Told one message a task, it draws for each, and while
 * more come than it can draw, a click waits behind all of them. So it hears everything that has
 * arrived in one task, and draws that once.
 */
function tellThePage(): void {
  for (let next = arrived.shift(); next !== undefined; next = arrived.shift()) {
    try {
      next()
    } catch (cause) {
      console.error(cause)
    }
  }
}

/**
 * Send one command; it answers what `RuntimeCommandResults` says that command answers, the
 * same map main's dispatch is checked against, so a reply typed one way on one side and another way
 * on the other does not typecheck. The one cast is the wire's own: `invoke` answers `any`.
 * What main said before its answer is told before it.
 */
export async function command<K extends RuntimeCommandKind>(
  payload: Extract<RuntimeCommand, { kind: K }> & { kind: K },
): Promise<RuntimeCommandResult<K>> {
  try {
    return (await ipcRenderer.invoke(RUNTIME_COMMAND_CHANNEL, payload)) as RuntimeCommandResult<K>
  } finally {
    tellThePage()
  }
}

/**
 * One subscription on a channel: the listener gets the first payload only, never the `IpcRendererEvent`
 * (its privileged `sender` stays here), and the returned function lets go of this registration's own
 * wrapper, so one callback registered twice is two subscriptions.
 */
export function subscription<Payload>(
  channel: string,
): (listener: (payload: Payload) => void) => () => void {
  return (listener) => {
    let listening = true
    const forward = (_event: IpcRendererEvent, payload: Payload): void => {
      const first = arrived.push(() => {
        if (listening) listener(payload)
      })
      if (first === 1) knock.postMessage(null)
    }
    ipcRenderer.on(channel, forward)
    return () => {
      listening = false
      ipcRenderer.off(channel, forward)
    }
  }
}
