import {
  hostedPackage as fixture,
  pluginNodeHostServerSource as source,
} from './fixtures/plugin-node-host-server'
import { pluginNodeRuntimeFixture } from './lib/plugin-node-runtime-fixture'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createPluginNodeHost } from '../src/main/plugins/node-host'

const cleanup: Array<() => Promise<void>> = []
afterEach(async () => {
  for (const close of cleanup.splice(0)) await close()
})
describe.skipIf(process.platform === 'win32')('plugin message guardian relay', () => {
  it('carries a plugin message and its acceptance over the existing guardian channel', async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'plugin-message-')))
    const { runtime } = await pluginNodeRuntimeFixture(root)
    const host = createPluginNodeHost({ root: join(root, 'private'), runtime })
    cleanup.push(async () => {
      await host.stop()
      await rm(root, { recursive: true, force: true })
    })
    const receive = vi.fn(async () => ({ accepted: true as const }))
    host.messages.receive = receive
    const body = source.replace(
      " if (req.url === '/v1/profiles') return res.end(JSON.stringify({profiles:[]}));",
      ` if (req.url === '/v1/message') {
        process.once('message', reply => res.end(JSON.stringify(reply)));
        process.send({channel:'brocrew-plugin-node:v1',runId:process.env.BROCREW_PLUGIN_RUN_ID,
          type:'conversation-message',request:'fictional-request',
          message:{workspace:'fictional-workspace',conversation:'sess_fictional',label:'Fictional',id:'event',text:'A new event'}});
        return;
      }
      if (req.url === '/v1/profiles') return res.end(JSON.stringify({profiles:[]}));`,
    )
    const child = await host.start(fixture(body))
    const ready = await child.ready()
    const reply = await (
      await fetch(ready.origin + '/v1/message', { headers: ready.admin().headers })
    ).json()
    expect(reply).toMatchObject({
      type: 'conversation-message-reply',
      request: 'fictional-request',
      accepted: true,
    })
    expect(receive).toHaveBeenCalledWith('chrome', {
      workspace: 'fictional-workspace',
      conversation: 'sess_fictional',
      label: 'Fictional',
      id: 'event',
      text: 'A new event',
    })
    expect(await child.stop()).toEqual({ exited: true })
  })
})
