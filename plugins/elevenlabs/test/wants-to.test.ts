import { it } from 'vitest'
import { expectPlainWords } from '../../shared/test/wants-to.js'
import { WANTS_TO } from '../src/wants-to.js'
import { boot } from './fixture.js'

it('says in plain words what each tool does', async () => {
  const { tools } = await (await boot({ withKey: false })).primary.listTools()
  expectPlainWords(tools as Parameters<typeof expectPlainWords>[0], WANTS_TO)
})
