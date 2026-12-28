import { app, shell, systemPreferences, type IpcMain, type IpcMainInvokeEvent } from 'electron'
import { registerDictationIpc } from '../dictation/ipc'
import { DictationService, dictationFolder } from '../dictation/service'
import { DICTATION_CHANNELS } from '../../shared/dictation'
import type { PluginSettingsController } from '../plugins/settings'
import { updateSettingsOf } from '../update-settings'
import { voiceHelperOf } from './helper'
import { registerVoiceIpc } from './ipc'
import { VoiceService } from './service'

/** Dictation for the app's windows: the Mac's own, and through a plugin a person chose. */
export function startVoice(
  ipc: Pick<IpcMain, 'handle' | 'removeHandler'>,
  plugins: Pick<PluginSettingsController, 'dictationPlugins' | 'transcribe'>,
  isAppWindow: (event: IpcMainInvokeEvent) => boolean,
  tellTheWindows: (channel: string) => void,
  hidden: boolean,
): () => void {
  const userData = app.getPath('userData')
  const { file } = updateSettingsOf({ appData: app.getPath('appData'), userData, hidden })
  const stops = [
    registerVoiceIpc(ipc, new VoiceService(voiceHelperOf(app)), isAppWindow, (url) =>
      shell.openExternal(url),
    ),
    registerDictationIpc(
      ipc,
      new DictationService(dictationFolder(userData), file, plugins, () =>
        tellTheWindows(DICTATION_CHANNELS.changed),
      ),
      // A window's recorder doesn't wait for the answer to macOS' question: it would record silence.
      async (ask) =>
        process.platform !== 'darwin' ||
        (ask
          ? systemPreferences.askForMediaAccess('microphone')
          : systemPreferences.getMediaAccessStatus('microphone') === 'granted'),
      isAppWindow,
    ),
  ]
  return () => stops.forEach((stop) => stop())
}
