import type { IpcRenderer } from 'electron'
import {
  DICTATION_CHANNELS,
  type DictationClient,
  type DictationResult,
  type DictationState,
} from '../shared/dictation'

export function dictationBridge(
  ipc: Pick<IpcRenderer, 'invoke' | 'on' | 'removeListener'>,
): DictationClient {
  return Object.freeze({
    read: () => ipc.invoke(DICTATION_CHANNELS.read) as Promise<DictationState>,
    choose: (plugin: string | null) =>
      ipc.invoke(DICTATION_CHANNELS.choose, plugin) as Promise<DictationState>,
    onChanged: (listener: () => void) => {
      const receive = (): void => listener()
      ipc.on(DICTATION_CHANNELS.changed, receive)
      return () => {
        ipc.removeListener(DICTATION_CHANNELS.changed, receive)
      }
    },
    microphone: () => ipc.invoke(DICTATION_CHANNELS.microphone) as Promise<boolean>,
    transcribe: (id: string, plugin: string | null, recording: ArrayBuffer) =>
      ipc.invoke(DICTATION_CHANNELS.transcribe, id, plugin, recording) as Promise<DictationResult>,
    cancel: async (id: string) => {
      await ipc.invoke(DICTATION_CHANNELS.cancel, id)
    },
  })
}
