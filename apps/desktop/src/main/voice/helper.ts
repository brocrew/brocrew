import { join } from 'node:path'
import { runVoiceHelper, type VoiceEngine } from './engine'

type ThisApp = Pick<Electron.App, 'isPackaged' | 'getAppPath'>

/** The voice helper that comes with this app, or the one built beside its sources. */
export const voiceHelper = (app: ThisApp): string =>
  app.isPackaged
    ? join(process.resourcesPath, '..', 'Helpers', 'brocrew-voice')
    : join(app.getAppPath(), 'resources', 'voice', process.arch, 'brocrew-voice')

export const voiceHelperOf =
  (app: ThisApp): VoiceEngine =>
  (state) => {
    if (process.platform !== 'darwin') throw new Error('Voice input requires macOS')
    return runVoiceHelper(voiceHelper(app), state)
  }
