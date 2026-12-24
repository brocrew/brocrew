import { createServer } from 'node:http'
import { expect, it } from 'vitest'
import { readEndpointModels } from '../src/opencode'

it('reads the null an older Ollama sends for its empty list as no models', async () => {
  const endpoint = createServer((_, response) => response.end('{"object":"list","data":null}'))
  await new Promise<void>((resolve) => endpoint.listen(0, '127.0.0.1', resolve))
  const host = `127.0.0.1:${String((endpoint.address() as { port: number }).port)}`
  const read = await readEndpointModels({ baseUrl: `http://${host}/v1`, apiKey: 'own-key' })
  endpoint.close()
  expect(read).toEqual({ refused: { ok: false, reason: `${host} lists no models.`, why: 'empty' } })
})
