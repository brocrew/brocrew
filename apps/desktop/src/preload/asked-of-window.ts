import type { IpcRenderer, IpcRendererEvent } from 'electron'
import {
  ASKED_OF_WINDOW_CHANNEL,
  WINDOW_DID_CHANNEL,
  type AskedOfWindow,
  type AsksWindow,
} from '../shared/asked-of-window'

/** The page does what main asks for; its answer goes back to main. */
export function onAskedOfWindow(
  ipc: Pick<IpcRenderer, 'on' | 'off' | 'send'>,
  act: AsksWindow,
): () => void {
  const asked = (_event: IpcRendererEvent, ask: number, what: AskedOfWindow): void => {
    const failed = { done: false, says: 'The window could not do it.' }
    void act(what)
      .catch(() => failed)
      .then((said) => ipc.send(WINDOW_DID_CHANNEL, ask, said))
  }
  ipc.on(ASKED_OF_WINDOW_CHANNEL, asked)
  return () => {
    ipc.off(ASKED_OF_WINDOW_CHANNEL, asked)
  }
}
