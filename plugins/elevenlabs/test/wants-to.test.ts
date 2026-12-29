import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { it } from 'vitest'
import { expectPlainWords } from '../../shared/test/wants-to.js'
import { createToolServer } from '../src/toolServer.js'
import { WANTS_TO } from '../src/wants-to.js'

it('says in plain words what each tool does', async () => {
  type Given = Parameters<typeof createToolServer>
  const server = createToolServer('1', {} as Given[1], {} as Given[2], {} as Given[3])
  const client = new Client({ name: 'fictional', version: '1' })
  const [here, there] = InMemoryTransport.createLinkedPair()
  await Promise.all([server.connect(there), client.connect(here)])
  const { tools } = await client.listTools()
  expectPlainWords(tools as Parameters<typeof expectPlainWords>[0], WANTS_TO)
  await client.close()
})
