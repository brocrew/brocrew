import type { IpcMain, IpcMainInvokeEvent } from 'electron'
import { DICTATION_CHANNELS, isDictationId, type DictationResult } from '../../shared/dictation'
import { whileTheWindowLasts } from '../voice/while-the-window-lasts'
import type { DictationService } from './service'

export function registerDictationIpc(
  ipc: Pick<IpcMain, 'handle' | 'removeHandler'>,
  service: DictationService,
  microphone: (ask: boolean) => Promise<boolean>,
  isAppWindow: (event: IpcMainInvokeEvent) => boolean,
): () => void {
  const only = (event: IpcMainInvokeEvent): void => {
    if (!isAppWindow(event)) throw new Error('Dictation is for the app’s own windows.')
  }
  ipc.handle(DICTATION_CHANNELS.read, (event, fresh: unknown) => {
    only(event)
    return fresh === true ? service.refresh() : service.state()
  })
  ipc.handle(DICTATION_CHANNELS.choose, (event, plugin: unknown) => {
    only(event)
    if (plugin !== null && typeof plugin !== 'string') throw new Error('Invalid dictation choice.')
    return service.choose(plugin)
  })
  ipc.handle(DICTATION_CHANNELS.microphone, (event, ask: unknown) => {
    only(event)
    return microphone(ask !== false)
  })
  ipc.handle(
    DICTATION_CHANNELS.transcribe,
    (
      event,
      id: unknown,
      plugin: unknown,
      recording: unknown,
      soFar: unknown,
    ): Promise<DictationResult> => {
      only(event)
      if (
        !isDictationId(id) ||
        (plugin !== null && typeof plugin !== 'string') ||
        !(recording instanceof ArrayBuffer)
      )
        throw new Error('Invalid recording.')
      // The recording is kept in that window: without it nobody can use the text or cancel.
      return whileTheWindowLasts(
        event.sender,
        () => service.cancel(id),
        () => service.transcribe(id, plugin, new Uint8Array(recording), soFar === true),
      )
    },
  )
  ipc.handle(DICTATION_CHANNELS.cancel, (event, id: unknown) => {
    only(event)
    if (isDictationId(id)) service.cancel(id)
  })
  return () => {
    service.close()
    for (const name of [
      DICTATION_CHANNELS.read,
      DICTATION_CHANNELS.choose,
      DICTATION_CHANNELS.microphone,
      DICTATION_CHANNELS.transcribe,
      DICTATION_CHANNELS.cancel,
    ])
      ipc.removeHandler(name)
  }
}
