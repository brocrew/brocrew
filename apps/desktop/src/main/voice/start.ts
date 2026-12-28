import {
  app,
  BrowserWindow,
  shell,
  systemPreferences,
  type IpcMain,
  type IpcMainInvokeEvent,
} from 'electron'
import { registerDictationIpc } from '../dictation/ipc'
import { DictationService, dictationFolder } from '../dictation/service'
import { DICTATION_CHANNELS } from '../../shared/dictation'
import type { PluginSettingsController } from '../plugins/settings'
import { tellEveryWindow } from '../runtime/window-broadcast'
import { updateSettingsOf } from '../update-settings'
import { hearFile } from './file'
import { voiceHelper, voiceHelperOf } from './helper'
import { registerVoiceIpc } from './ipc'
import { VoiceService } from './service'

/** Who turns speech into text on this computer, for the app's windows and its agents. */
export function startDictation(
  plugins: Pick<PluginSettingsController, 'dictationPlugins' | 'transcribe'>,
  hidden: boolean,
): DictationService {
  const userData = app.getPath('userData')
  const { file } = updateSettingsOf({ appData: app.getPath('appData'), userData, hidden })
  return new DictationService(
    dictationFolder(userData),
    file,
    plugins,
    () =>
      tellEveryWindow(
        BrowserWindow.getAllWindows(),
        DICTATION_CHANNELS.changed,
        null,
        console.warn,
      ),
    process.platform === 'darwin' ? hearFile.bind(null, voiceHelper(app)) : undefined,
  )
}

/** Dictation for the app's windows: the Mac's own, and through a plugin a person chose. */
export function startVoice(
  ipc: Pick<IpcMain, 'handle' | 'removeHandler'>,
  dictation: DictationService,
  isAppWindow: (event: IpcMainInvokeEvent) => boolean,
): () => void {
  const stops = [
    registerVoiceIpc(ipc, new VoiceService(voiceHelperOf(app)), isAppWindow, (url) =>
      shell.openExternal(url),
    ),
    registerDictationIpc(
      ipc,
      dictation,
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
