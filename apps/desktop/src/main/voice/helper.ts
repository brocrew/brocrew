import { join } from 'node:path'
import { runVoiceHelper, type VoiceEngine } from './engine'

/** Runs the voice helper that comes with this app, or the one built beside its sources. */
export const voiceHelperOf =
  (app: Pick<Electron.App, 'isPackaged' | 'getAppPath'>): VoiceEngine =>
  (state, expected) => {
    if (process.platform !== 'darwin') throw new Error('Voice input requires macOS')
    const binary = app.isPackaged
      ? join(process.resourcesPath, '..', 'Helpers', 'brocrew-voice')
      : join(app.getAppPath(), 'resources', 'voice', process.arch, 'brocrew-voice')
    return runVoiceHelper(binary, state, undefined, expected)
  }
