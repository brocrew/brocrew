import { ipcRenderer, type IpcRendererEvent } from 'electron'
import {
  RUNTIME_COMMAND_CHANNEL,
  type RuntimeCommand,
  type RuntimeCommandKind,
  type RuntimeCommandResult,
} from '../shared/runtime-ipc'

/**
 * Send one command; it answers what `RuntimeCommandResults` says that command answers, the
 * same map main's dispatch is checked against, so a reply typed one way on one side and another way
 * on the other does not typecheck. The one cast is the wire's own: `invoke` answers `any`.
 */
export function command<K extends RuntimeCommandKind>(
  payload: Extract<RuntimeCommand, { kind: K }> & { kind: K },
): Promise<RuntimeCommandResult<K>> {
  return ipcRenderer.invoke(RUNTIME_COMMAND_CHANNEL, payload) as Promise<RuntimeCommandResult<K>>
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
    const forward = (_event: IpcRendererEvent, payload: Payload): void => listener(payload)
    ipcRenderer.on(channel, forward)
    return () => {
      ipcRenderer.off(channel, forward)
    }
  }
}
