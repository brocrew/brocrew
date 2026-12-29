import { join } from 'node:path'
import {
  app,
  BrowserWindow,
  shell,
  systemPreferences,
  type IpcMain,
  type IpcMainInvokeEvent,
} from 'electron'
import { registerDictationIpc } from '../dictation/ipc'
import { DictationService } from '../dictation/service'
import { DICTATION_CHANNELS } from '../../shared/dictation'
import { SPEAKING_CHANNELS } from '../../shared/speaking'
import type { PluginSettingsController } from '../plugins/settings'
import { tellEveryWindow } from '../runtime/window-broadcast'
import { registerSpeakingIpc } from '../speaking/ipc'
import { SpeakingService } from '../speaking/service'
import { SpeechFiles, speechFolder } from '../speech/on-its-way'
import { updateSettingsOf } from '../update-settings'
import { hearFile } from './file'
import { voiceHelper, voiceHelperOf } from './helper'
import { registerVoiceIpc } from './ipc'
import { VoiceService } from './service'

/** Who turns speech into text on this computer, and who speaks: for the app's windows and its agents. */
export function startSpeech(
  plugins: Pick<
    PluginSettingsController,
    'dictationPlugins' | 'transcribe' | 'speakingPlugins' | 'speak' | 'onPluginsChanged'
  >,
  hidden: boolean,
) {
  const userData = app.getPath('userData')
  const { file } = updateSettingsOf({ appData: app.getPath('appData'), userData, hidden })
  const files = new SpeechFiles(speechFolder(userData))
  const tell = (channel: string) => () =>
    tellEveryWindow(BrowserWindow.getAllWindows(), channel, null, console.warn)
  const dictation = new DictationService(
    files,
    file,
    plugins,
    tell(DICTATION_CHANNELS.changed),
    process.platform === 'darwin' ? hearFile.bind(null, voiceHelper(app)) : undefined,
  )
  const speaking = new SpeakingService(
    files,
    file,
    join(userData, 'speaking.json'),
    plugins,
    tell(SPEAKING_CHANNELS.changed),
  )
  // Known before an agent or a person asks: who spoke until now, and what a new plugin brings.
  speaking.state()
  plugins.onPluginsChanged?.(() => {
    dictation.state()
    speaking.state()
  })
  return {
    dictation,
    speaking,
    forAgents: { textOfRecording: dictation.textOf, silentPlugins: () => speaking.silent() },
  }
}

/**
 * Speech for the app's windows: dictation, the Mac's own and through a plugin a person chose, and
 * reading aloud through one.
 */
export function startVoice(
  ipc: Pick<IpcMain, 'handle' | 'removeHandler'>,
  { dictation, speaking }: Pick<ReturnType<typeof startSpeech>, 'dictation' | 'speaking'>,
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
    registerSpeakingIpc(ipc, speaking, isAppWindow),
  ]
  return () => stops.forEach((stop) => stop())
}
