import { afterEach, it } from 'vitest'
import { expectPlainWords } from '../../shared/test/wants-to.js'
import { createAgentChromeTools } from '../src/tools/index.js'
import { WANTS_TO } from '../src/tools/wants-to.js'
import { harnessWithTab, removeHarnessesWithTab } from './fakes.js'

afterEach(removeHarnessesWithTab)

it('says in plain words what each tool does', async () => {
  const { h } = await harnessWithTab()
  expectPlainWords(
    createAgentChromeTools(h.deps).map((one) => one.definition),
    WANTS_TO,
  )
})
