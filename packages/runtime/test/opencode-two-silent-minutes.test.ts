import { mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { MAY_STILL_BE_READING, stallNotice } from '../src/internal/stall-watchdog'
import { OpencodeRuntime } from '../src/opencode'
import { heardFrom } from './helpers/opencode-session'
import { ScriptedAcp } from './helpers/scripted-opencode-acp'

it.each([
  ['a server without a key', undefined, MAY_STILL_BE_READING],
  ['an endpoint with a key', 'own-key', stallNotice(120_000, false)],
])('says of two silent minutes on %s what holds there', async (_, apiKey, says) => {
  const providerHome = await mkdtemp(join(tmpdir(), 'opencode-silent-'))
  const models = JSON.stringify({ data: [{ id: 'small-model' }] })
  const endpoint = createServer((_request, response) => response.end(models))
  await new Promise<void>((resolve) => endpoint.listen(0, '127.0.0.1', resolve))
  const { port } = endpoint.address() as { port: number }
  const baseUrl = `http://127.0.0.1:${String(port)}/v1`
  const acp = new ScriptedAcp()
  const runtime = new OpencodeRuntime(
    '/opt/opencode',
    { baseUrl, ...(apiKey && { apiKey }) },
    () => acp,
  )
  const handle = await runtime.start({ providerHome, cwd: '/work', model: 'small-model' })
  const { seen } = heardFrom(handle)
  try {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    await handle.send('go')
    await vi.advanceTimersByTimeAsync(120_000)
    vi.useRealTimers()
    await vi.waitFor(() => expect(seen('error')).toMatchObject([{ message: says, stall: true }]))
    acp.prompt!.resolve({ stopReason: 'end_turn' })
  } finally {
    vi.useRealTimers()
    await handle.close()
    endpoint.close()
    await rm(providerHome, { recursive: true, force: true })
  }
})
