import { fork } from 'node:child_process'
import { readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { once } from 'node:events'
import { expect, it } from 'vitest'
import { CALLER_IDENTITY_FEATURE } from '../../shared/conversation-messages.js'
import { buildElevenLabsPackage } from '../build.mjs'
import manifest from '../manifest-template.json'
import { adminToken, boot, KEY, temporary } from './fixture.js'

it('offers exactly three tools and keeps the settings route private', async () => {
  const f = await boot({ withKey: false })
  const { tools } = await f.primary.listTools()
  expect(tools.map(({ name }) => name)).toEqual(['list_voices', 'choose_voice', 'speak'])
  expect(tools.every(({ inputSchema }) => inputSchema.additionalProperties === false)).toBe(true)
  expect((await f.request('/v1/configuration')).status).toBe(401)
  expect((await f.view()).keySaved).toBe(false)
  expect((await f.view()).voices).toEqual([])
  expect((await f.apply({ action: 'save-key', key: KEY })).body).toEqual({ applied: true })
  await f.apply({ action: 'check-key' })
  expect(f.provider.lists).toHaveLength(1)
  const view = await f.view()
  expect(view.keyResult).toBe('works')
  expect(view.voices).toEqual(expect.arrayContaining([{ id: 'voice-a', name: expect.any(String) }]))
  const listed = f.provider.lists.length
  await f.view()
  expect(f.provider.lists).toHaveLength(listed)
  expect((await f.apply({ action: 'try-voice', voiceId: 'voice-a', text: 'Sample' })).status).toBe(
    200,
  )
  expect(f.provider.syntheses).toEqual([{ voice: 'voice-a', text: 'Sample' }])
  expect((await f.view()).assignments).toEqual([])
  await f.apply({ action: 'remove-key' })
  expect((await f.view()).keySaved).toBe(false)
})

it('says the voice list could not load, and loads it after a working key is saved', async () => {
  const f = await boot({ withKey: false })
  await f.apply({ action: 'save-key', key: 'fictional-wrong-key' })
  expect((await f.view()).voices).toBeNull()
  await f.apply({ action: 'save-key', key: KEY })
  expect((await f.view()).voices).toHaveLength(4)
})

it('accepts longer settings fields through admin HTTP and saves an empty disabled intro', async () => {
  const f = await boot()
  const template = 'Please welcome {agent-name}. '.repeat(50)
  expect((await f.apply({ action: 'save-intro', enabled: true, template })).status).toBe(200)
  expect((await f.view()).intro).toEqual({ enabled: true, template })
  expect((await f.apply({ action: 'save-intro', enabled: false, template: '' })).status).toBe(200)
  expect((await f.view()).intro).toEqual({ enabled: false, template: '' })

  const voiceId = 'fictional-voice-id-'.repeat(14)
  const text = 'Here is a longer sample. '.repeat(60)
  f.provider.displayed.set(voiceId, 'Long voice ID')
  expect((await f.apply({ action: 'try-voice', voiceId, text })).status).toBe(200)
  expect(f.provider.syntheses).toEqual([{ voice: voiceId, text }])
})

it.each(manifest.platforms)(
  'builds the $os/$cpu archive with its declared page and host features',
  async (target) => {
    const output = join(temporary(), 'bundle')
    const release = await buildElevenLabsPackage(output, 'a'.repeat(40), target)
    const packaged = JSON.parse(readFileSync(join(output, 'package/plugin.json'), 'utf8'))
    expect(release).toMatchObject({
      id: 'elevenlabs',
      version: manifest.version,
      platforms: [target],
    })
    expect(packaged.hostApi.requiredFeatures).toEqual(['contributions-v1', CALLER_IDENTITY_FEATURE])
    expect(packaged.files.map(({ path }: { path: string }) => path)).toEqual(
      expect.arrayContaining([
        'server.mjs',
        ...manifest.ui.assets.map(({ path }) => path),
        'licenses/dependencies.json',
      ]),
    )
  },
)

it('boots the bundled server and reads its settings without a provider call', async () => {
  const home = realpathSync(temporary())
  const authPath = join(home, 'app-auth.json')
  writeFileSync(
    authPath,
    JSON.stringify({ mcpToken: 'fictional-agent-token'.repeat(4), adminToken }),
  )
  const dest = join(home, 'bundle')
  await buildElevenLabsPackage(dest, 'b'.repeat(40), manifest.platforms[0])
  const server = fork(join(dest, 'package/server.mjs'), [], {
    env: {
      BROCREW_ELEVENLABS_DATA: home,
      BROCREW_ELEVENLABS_AUTH: authPath,
      BROCREW_PLUGIN_RUN_ID: 'fixture-run',
    },
    stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
  })
  const exited = once(server, 'exit')
  try {
    const ready = await Promise.race([
      once(server, 'message').then(([message]) => message),
      exited.then(() => {
        throw new Error('The plugin stopped before announcing its port.')
      }),
    ])
    expect(ready).toMatchObject({ type: 'listening', runId: 'fixture-run' })
    const response = await fetch(`http://127.0.0.1:${ready.port}/v1/configuration`, {
      headers: { authorization: `Bearer ${adminToken}` },
    })
    expect(await response.json()).toMatchObject({
      keySaved: false,
      assignments: [],
      intro: { enabled: false },
    })
  } finally {
    server.kill()
    await exited
  }
})
