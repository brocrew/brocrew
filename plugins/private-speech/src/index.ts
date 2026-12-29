import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { runPlugin } from '../../shared/run-plugin.js'
import { startPrivateSpeech } from './app.js'
import { loadConfig } from './config.js'

/** The engine program's SHA-256, written in when the package is built. */
declare const BROCREW_ENGINE_SHA256: string

const beside = (...names: string[]) =>
  path.join(path.dirname(fileURLToPath(import.meta.url)), ...names)

runPlugin('private-speech', import.meta.url, () =>
  startPrivateSpeech(loadConfig(process.env), {
    program: beside('bin', process.platform === 'win32' ? 'speech-engine.exe' : 'speech-engine'),
    sha256: BROCREW_ENGINE_SHA256,
    voices: beside('voices'),
    rules: beside('text_processing_rs_bg.wasm'),
  }),
)
