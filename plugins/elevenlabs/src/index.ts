import { runPlugin } from '../../shared/run-plugin.js'
import { startElevenLabs } from './app.js'
import { loadConfig } from './config.js'

runPlugin('elevenlabs', import.meta.url, () => startElevenLabs(loadConfig(process.env)))
