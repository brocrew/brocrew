import { it } from 'vitest'
import { expectPlainWords } from '../../shared/test/wants-to.js'
import { createWhatsAppTools } from '../src/tools/index.js'
import { WANTS_TO } from '../src/tools/wants-to.js'

it('says in plain words what each tool does', () => {
  const deps = { config: { files: '/files', downloads: '/downloads' }, settings: {}, bridge: {} }
  const tools = createWhatsAppTools(deps as unknown as Parameters<typeof createWhatsAppTools>[0])
  expectPlainWords(
    tools.map((one) => one.definition),
    WANTS_TO,
  )
})
