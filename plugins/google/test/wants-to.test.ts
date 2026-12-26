import { it } from 'vitest'
import { expectPlainWords } from '../../shared/test/wants-to.js'
import { createGoogleTools } from '../src/tools.js'
import { WANTS_TO } from '../src/wants-to.js'

it('says in plain words what each tool does', () => {
  const tools = createGoogleTools({} as Parameters<typeof createGoogleTools>[0])
  expectPlainWords(
    tools.map((one) => one.definition),
    WANTS_TO,
  )
})
