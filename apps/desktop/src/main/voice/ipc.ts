import type { IpcMain, IpcMainInvokeEvent } from 'electron'
import {
  VOICE_CHANNELS,
  expectedWords,
  isVoiceId,
  isVoiceSettingsPane,
  type VoiceResult,
  type VoiceSettingsPane,
} from '../../shared/voice'
import { VoiceService } from './service'
import { whileTheWindowLasts } from './while-the-window-lasts'

/** The Privacy & Security panes macOS opens for these links. The renderer names a pane, never a URL. */
export const VOICE_SETTINGS: Record<VoiceSettingsPane, string> = {
  microphone: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone',
  speech: 'x-apple.systempreferences:com.apple.preference.security?Privacy_SpeechRecognition',
}

/** Windows lets apps use the microphone on one page of its own Settings. */
const WINDOWS_MICROPHONE = 'ms-settings:privacy-microphone'

export function registerVoiceIpc(
  ipc: Pick<IpcMain, 'handle' | 'removeHandler'>,
  service: VoiceService,
  isAppWindow: (event: IpcMainInvokeEvent) => boolean,
  openSettings: (url: string) => Promise<void>,
): () => void {
  let closed = false
  ipc.handle(
    VOICE_CHANNELS.start,
    async (event, id: unknown, expected: unknown): Promise<VoiceResult> => {
      if (closed || !isAppWindow(event) || !isVoiceId(id))
        return { ok: false, error: 'unavailable' }
      const sender = event.sender
      return whileTheWindowLasts(
        sender,
        () => service.cancel(sender, id),
        () =>
          service.start(
            sender,
            id,
            (phase) => {
              if (!sender.isDestroyed()) sender.send(VOICE_CHANNELS.state, { id, phase })
            },
            expectedWords(expected),
          ),
      )
    },
  )
  ipc.handle(VOICE_CHANNELS.stop, (event, id: unknown) => {
    if (!closed && isAppWindow(event) && isVoiceId(id)) service.stop(event.sender, id)
  })
  ipc.handle(VOICE_CHANNELS.cancel, (event, id: unknown) => {
    if (!closed && isAppWindow(event) && isVoiceId(id)) service.cancel(event.sender, id)
  })
  ipc.handle(VOICE_CHANNELS.openSettings, async (event, pane: unknown) => {
    if (!closed && isAppWindow(event) && isVoiceSettingsPane(pane))
      await openSettings(
        process.platform === 'win32' && pane === 'microphone'
          ? WINDOWS_MICROPHONE
          : VOICE_SETTINGS[pane],
      ).catch(() => undefined)
  })
  return () => {
    closed = true
    service.close()
    for (const name of [
      VOICE_CHANNELS.start,
      VOICE_CHANNELS.stop,
      VOICE_CHANNELS.cancel,
      VOICE_CHANNELS.openSettings,
    ])
      ipc.removeHandler(name)
  }
}
