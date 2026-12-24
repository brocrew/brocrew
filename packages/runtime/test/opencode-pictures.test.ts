import { mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { prepareLaunch } from '../src/opencode/launch'
import { modelFailure } from '../src/opencode/model-failure'

type Row = Record<string, unknown>

/** What OpenCode is told each model takes, at a start on `loaf` with these answers. */
async function taken(rows: Row[], shows: Record<string, Row>, apiKey?: string) {
  const providerHome = await mkdtemp(join(tmpdir(), 'opencode-pictures-'))
  const server = createServer((request, response) => {
    let body = ''
    request.on('data', (chunk) => (body += chunk))
    request.on('end', () => {
      if (request.url === '/v1/models') return response.end(JSON.stringify({ data: rows }))
      const { model } = JSON.parse(body || '{}') as { model?: string }
      const shown = request.url === '/api/show' ? shows[model ?? ''] : undefined
      return response.writeHead(shown ? 200 : 404).end(JSON.stringify(shown ?? {}))
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as { port: number }
  const prepared = await prepareLaunch(
    { baseUrl: `http://127.0.0.1:${String(port)}/v1`, ...(apiKey && { apiKey }) },
    { providerHome, model: 'loaf' },
    providerHome,
    async () => ({ text: 'unused' }),
  )
  const config = JSON.parse(prepared.launch.env['OPENCODE_CONFIG_CONTENT']!) as {
    providers: Record<string, { models: Record<string, { capabilities: { input: string[] } }> }>
  }
  await prepared.close()
  server.closeAllConnections()
  server.close()
  await rm(providerHome, { recursive: true, force: true })
  return Object.fromEntries(
    Object.entries(config.providers['brocrew']!.models).map(([id, { capabilities }]) => [
      id,
      capabilities.input,
    ]),
  )
}

const SEES = ['text', 'image']
const READS = ['text']

it.each<[string, Row, string[]]>([
  ['lists pictures', { input_modalities: ['text', 'image'] }, SEES],
  ['lists them one level down', { architecture: { input_modalities: ['image', 'text'] } }, SEES],
  ['says yes to pictures', { supports_image_in: true }, SEES],
  ['lists text alone', { input_modalities: ['text'] }, READS],
  ['says no to pictures', { supports_image_in: false }, READS],
  ['says nothing', {}, READS],
  ['sends anything but a list', { input_modalities: 'image' }, READS],
])('tells OpenCode what an endpoint’s model takes when its row %s', async (_, row, input) => {
  expect(await taken([{ id: 'loaf', ...row }], {}, 'own-key')).toEqual({ loaf: input })
})

it('tells OpenCode of each of Ollama’s models whether it sees, not only the chosen one', async () => {
  const shows = {
    loaf: { capabilities: ['completion', 'tools'] },
    bun: { capabilities: ['completion', 'tools', 'vision'] },
  }
  expect(await taken([{ id: 'loaf' }, { id: 'bun' }], shows)).toEqual({ loaf: READS, bun: SEES })
})

it.each([
  'Internal error: this model does not support image input',
  'Internal error: image input is not supported - hint: you may need to provide the mmproj',
  'Internal error: messages[4]: unknown variant `image_url`, expected `text`',
  'Internal error: image_url is only supported by certain models',
  'Internal error: fictional-model is not a multimodal model',
])('says what to do when a model refuses a picture after all: %s', (said) => {
  const failure = modelFailure(said, { settingHelps: false, ifUnreached: 'unused' })
  expect(failure?.presentation.message).toBe('This model can’t see pictures. Pick another model.')
})

it.each([
  'Internal error: the image is too large',
  'Internal error: this model does not support image/tiff',
  'Internal error: this model does not support image sizes over 4096',
])('leaves another failure over a picture in the server’s words: %s', (said) => {
  expect(modelFailure(said, { settingHelps: false, ifUnreached: 'unused' })).toBeUndefined()
})
