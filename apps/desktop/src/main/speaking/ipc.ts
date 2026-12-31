import type { IpcMain, IpcMainInvokeEvent } from 'electron'
import { isSpeakingId, SPEAKING_CHANNELS, type SpokenResult } from '../../shared/speaking'
import { SpeakingAgentShape } from '../plugins/lifecycle/speaking'
import { whileTheWindowLasts } from '../voice/while-the-window-lasts'
import type { SpeakingService } from './service'

export function registerSpeakingIpc(
  ipc: Pick<IpcMain, 'handle' | 'removeHandler'>,
  service: SpeakingService,
  isAppWindow: (event: IpcMainInvokeEvent) => boolean,
): () => void {
  const only = (event: IpcMainInvokeEvent): void => {
    if (!isAppWindow(event)) throw new Error('Reading aloud is for the app’s own windows.')
  }
  ipc.handle(SPEAKING_CHANNELS.read, (event, fresh: unknown) => {
    only(event)
    return fresh === true ? service.refresh() : service.state()
  })
  ipc.handle(SPEAKING_CHANNELS.choose, (event, plugin: unknown) => {
    only(event)
    if (plugin !== null && typeof plugin !== 'string') throw new Error('Invalid choice.')
    return service.choose(plugin)
  })
  ipc.handle(
    SPEAKING_CHANNELS.speak,
    (event, id: unknown, plugin: unknown, text: unknown, by: unknown): Promise<SpokenResult> => {
      only(event)
      const agent = SpeakingAgentShape.parse(by)
      if (!isSpeakingId(id) || typeof plugin !== 'string' || typeof text !== 'string')
        throw new Error('Invalid text to read.')
      return whileTheWindowLasts(
        event.sender,
        () => service.stop(id),
        () =>
          service.speak(id, plugin, text, agent, (phase) => {
            if (!event.sender.isDestroyed()) event.sender.send(SPEAKING_CHANNELS.phase, id, phase)
          }),
      )
    },
  )
  ipc.handle(SPEAKING_CHANNELS.stop, (event, id: unknown) => {
    only(event)
    if (isSpeakingId(id)) service.stop(id)
  })
  return () => {
    service.close()
    const { read, choose, speak, stop } = SPEAKING_CHANNELS
    for (const name of [read, choose, speak, stop]) ipc.removeHandler(name)
  }
}
