import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { writeAtomicallySync } from '../../shared/atomic-file.js'
import { agentVoices, readIfThere } from '../../shared/speaking/agent-voices.js'

export function voiceStore(home: string) {
  const secret = join(home, 'api-key')
  return {
    ...agentVoices(home),
    key: () => readIfThere(secret),
    setKey: (key: string) => writeAtomicallySync(secret, key),
    removeKey: () => rmSync(secret, { force: true }),
  }
}
