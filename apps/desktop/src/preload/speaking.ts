import type { IpcRenderer, IpcRendererEvent } from 'electron'
import {
  SPEAKING_CHANNELS,
  type SpeakingAgent,
  type SpeakingClient,
  type SpeakingPhase,
  type SpeakingState,
  type SpokenResult,
} from '../shared/speaking'

export function speakingBridge(
  ipc: Pick<IpcRenderer, 'invoke' | 'on' | 'removeListener'>,
): SpeakingClient {
  const hear = (channel: string, receive: (event: IpcRendererEvent, ...said: never[]) => void) => {
    const listener = receive as (event: IpcRendererEvent, ...said: unknown[]) => void
    ipc.on(channel, listener)
    return () => {
      ipc.removeListener(channel, listener)
    }
  }
  return Object.freeze({
    read: (fresh?: true) => ipc.invoke(SPEAKING_CHANNELS.read, fresh) as Promise<SpeakingState>,
    choose: (plugin: string | null) =>
      ipc.invoke(SPEAKING_CHANNELS.choose, plugin) as Promise<SpeakingState>,
    onChanged: (listener: () => void) => hear(SPEAKING_CHANNELS.changed, () => listener()),
    speak: (id: string, plugin: string, text: string, agent: SpeakingAgent) =>
      ipc.invoke(SPEAKING_CHANNELS.speak, id, plugin, text, agent) as Promise<SpokenResult>,
    onPhase: (listener: (id: string, phase: SpeakingPhase) => void) =>
      hear(SPEAKING_CHANNELS.phase, (_event, id: string, phase: SpeakingPhase) =>
        listener(id, phase),
      ),
    stop: async (id: string) => {
      await ipc.invoke(SPEAKING_CHANNELS.stop, id)
    },
  })
}
