import { fork } from 'node:child_process'
import { readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { once } from 'node:events'
import { expect, it, vi } from 'vitest'
import { CALLER_IDENTITY_FEATURE } from '../../shared/conversation-messages.js'
import { buildElevenLabsPackage } from '../build.mjs'
import manifest from '../manifest-template.json'
import { KEYS_PAGE } from '../src/adminRoutes.js'
import { adminToken, boot, KEY, OTHER_KEY, temporary } from './fixture.js'

it('offers exactly three tools and keeps the settings route private', async () => {
  const f = await boot({ withKey: false })
  const { tools } = await f.primary.listTools()
  expect(tools.map(({ name }) => name)).toEqual([
    'list_voices',
    'choose_voice',
    'speak',
    'transcribe',
  ])
  expect(tools.every(({ inputSchema }) => inputSchema.additionalProperties === false)).toBe(true)
  // An agent on a server has its recording brought to this computer.
  expect(tools.at(-1)!._meta).toEqual({ brocrewFileFields: ['file'] })
  expect((await f.request('/v1/configuration')).status).toBe(401)
  expect((await f.view()).keySaved).toBe(false)
  expect((await f.apply({ action: 'save-key', key: KEY })).body).toEqual({ applied: true })
  expect((await f.view()).keyResult).toBe('works')
  expect((await f.apply({ action: 'try-voice', voiceId: 'voice-a', text: 'Sample' })).status).toBe(
    200,
  )
  expect(f.provider.syntheses).toEqual([{ voice: 'voice-a', text: 'Sample' }])
  expect((await f.view()).assignments).toEqual([])
  await f.apply({ action: 'remove-key' })
  expect((await f.view()).keySaved).toBe(false)
})

it('opens ElevenLabs’ page for keys in the person’s browser, and changes nothing', async () => {
  const f = await boot({ withKey: false })
  const before = await f.view()
  expect((await f.apply({ action: 'get-key' })).body).toEqual({ applied: true })
  expect(f.opened).toEqual([KEYS_PAGE])
  expect(await f.view()).toEqual(before)
})

const loaded = async (f: Awaited<ReturnType<typeof boot>>) => {
  let view = await f.view()
  await vi.waitFor(async () => {
    view = await f.view()
    expect(view.voicesState).not.toBe('loading')
  })
  return view
}

it('loads the account voices for the page in the background, once per key, without holding the read', async () => {
  const f = await boot({ withKey: false })
  expect(await f.view()).toMatchObject({ voices: [], voicesState: 'none' })
  const release = f.provider.holdLists()
  await f.apply({ action: 'save-key', key: KEY })
  const reads = await Promise.all([f.view(), f.view(), f.view()])
  expect(reads.every((view) => view.voicesState === 'loading')).toBe(true)
  release()
  const view = await loaded(f)
  expect(view.voicesState).toBe('ready')
  expect(view.voices).toEqual([
    { id: 'voice-a', name: 'Ash', detail: 'female · british' },
    { id: 'voice-b', name: 'Birch', detail: 'male · old' },
    { id: 'voice-c', name: 'Cedar', detail: '' },
    { id: 'voice-d', name: '(unnamed voice)', detail: '' },
  ])
  const listed = f.provider.lists.length
  await f.view()
  expect(f.provider.lists).toHaveLength(listed)
  expect(listed).toBe(2)
  await f.apply({ action: 'remove-key' })
  expect(await f.view()).toMatchObject({ voices: [], voicesState: 'none' })
})

it('shows the voice name next to the id of an agent’s saved voice', async () => {
  const f = await boot()
  await f.call('choose_voice', { voice_id: 'voice-b' })
  await loaded(f)
  expect((await f.view()).assignments).toEqual([
    { slug: 'lark', name: 'Lark', voiceId: 'voice-b', voiceName: 'Birch' },
  ])
})

it('leaves out voice names before it lets a settings answer outgrow one host frame', async () => {
  const home = temporary()
  const choices = Object.fromEntries(
    Array.from({ length: 250 }, (_, n) => [
      `agent-${100 + n}`,
      { voiceId: 'voice-a', name: 'N'.repeat(60), speed: 1.1 },
    ]),
  )
  writeFileSync(
    join(home, 'voices.json'),
    JSON.stringify({ choices, intro: { enabled: false, template: '' } }),
  )
  const f = await boot({ home })
  const view = await loaded(f)
  // Names go first, then agents from the end of the table, and the page is told how many.
  expect(view.assignments.every(({ voiceName }: { voiceName?: string }) => !voiceName)).toBe(true)
  expect(view.assignments.length).toBeLessThan(250)
  expect(view.assignments.length + view.assignmentsHidden).toBe(250)
  // Rows that do not fit stay reachable: removing a shown one brings the next into view.
  const first = view.assignments[0].slug
  await f.apply({ action: 'remove-voice', slug: first })
  const after = await f.view()
  expect(after.assignments.some(({ slug }: { slug: string }) => slug === first)).toBe(false)
  expect(after.assignments.length + after.assignmentsHidden).toBe(249)
  expect(after.assignmentsHidden).toBeLessThanOrEqual(view.assignmentsHidden)
  expect(Buffer.byteLength(JSON.stringify(view))).toBeLessThan(16 * 1024)
})

it('drops a list the old key was still loading when the key was replaced', async () => {
  const f = await boot({ withKey: false })
  // One page of voices, so each key's load is a single answer.
  f.provider.displayed.delete('voice-c')
  f.provider.displayed.delete('voice-d')
  const release = f.provider.holdLists(KEY)
  await f.apply({ action: 'save-key', key: KEY })
  expect((await f.view()).voicesState).toBe('loading')
  await f.apply({ action: 'save-key', key: OTHER_KEY })
  const second = await loaded(f)
  expect(second.voices[0].name).toBe('Ash (second key)')
  release()
  // Both answers have been sent; one settings round trip later the old one has been through the cache path.
  await vi.waitFor(() =>
    expect(f.provider.answered.filter((page) => page === null)).toHaveLength(2),
  )
  await f.view()
  expect((await f.view()).voices[0].name).toBe('Ash (second key)')
  await f.apply({ action: 'remove-key' })
  expect(await f.view()).toMatchObject({ voices: [], voicesState: 'none' })
})

it('shows the plan and characters used, and names a missing permission wherever one is refused', async () => {
  const f = await boot({ withKey: false })
  await f.apply({ action: 'save-key', key: KEY })
  expect(await f.view()).toMatchObject({
    keyResult: 'works',
    balance: { plan: 'creator', used: 1234, limit: 100000 },
    balanceNote: null,
    permissions: ['text_to_speech', 'voices_read', 'user_read', 'speech_to_text'],
  })

  f.provider.revoke('user_read')
  await f.apply({ action: 'check-key' })
  expect(await f.view()).toMatchObject({
    keyResult: 'works',
    balance: null,
    balanceNote: 'missing',
  })

  f.provider.revoke('voices_read')
  await f.apply({ action: 'check-key' })
  expect(await f.view()).toMatchObject({ keyResult: 'missing', keyMissing: 'voices_read' })
  const refused = await loaded(f)
  expect(refused.voicesState).toBe('failed')
  expect(refused.voicesProblem).toBe(
    'ElevenLabs refused this key: it is missing the voices_read permission.',
  )
  expect(await f.refuse('list_voices')).toBe(refused.voicesProblem)

  f.provider.revoke('text_to_speech')
  await f.apply({ action: 'save-key', key: KEY })
  const preview = await f.apply({ action: 'try-voice', voiceId: 'voice-a', text: 'Sample' })
  expect(preview.status).toBe(200)
  expect((await f.view()).previewResult).toBe(
    'ElevenLabs refused this key: it is missing the text_to_speech permission.',
  )
})

it('says a permission is missing, without naming one, when ElevenLabs names one this plugin does not know', async () => {
  const f = await boot({ withKey: false })
  f.provider.revoke('user_read', 'mystery_scope')
  await f.apply({ action: 'save-key', key: KEY })
  expect(await f.view()).toMatchObject({
    keyResult: 'works',
    balanceNote: 'missing',
    balanceMissing: '',
  })
  f.provider.revoke('voices_read', 'mystery_scope')
  await f.apply({ action: 'check-key' })
  expect(await f.view()).toMatchObject({ keyResult: 'missing', keyMissing: '' })
  expect(await f.refuse('list_voices')).toBe(
    'ElevenLabs refused this key: a permission is missing.',
  )
})

it('says the list could not load for a refused key, and loads it after a working key is saved', async () => {
  const f = await boot({ withKey: false })
  await f.apply({ action: 'save-key', key: 'fictional-wrong-key' })
  // The saved key is checked straight away.
  expect((await f.view()).keyResult).toBe('refused')
  expect((await loaded(f)).voicesState).toBe('failed')
  await f.apply({ action: 'save-key', key: KEY })
  expect((await f.view()).keyResult).toBe('works')
  expect((await loaded(f)).voicesState).toBe('ready')
  await f.apply({ action: 'remove-key' })
  expect((await f.view()).keyResult).toBeNull()
})

it('keeps the settings answer inside what one host frame carries, and says there are more', async () => {
  const f = await boot({ withKey: false })
  f.provider.displayed.clear()
  // Three bytes a character: the answer is measured in bytes, not characters.
  for (let n = 0; n < 400; n++)
    f.provider.displayed.set(`voice-${n}-${'x'.repeat(30)}`, '日'.repeat(60))
  await f.apply({ action: 'save-key', key: KEY })
  const view = await loaded(f)
  expect(view.voicesState).toBe('more')
  expect(view.voices.length).toBeGreaterThan(0)
  expect(view.voices[0].name).toHaveLength(40)
  expect(Buffer.byteLength(JSON.stringify(view))).toBeLessThan(16 * 1024)
})

it('says there are no voices when the account has none', async () => {
  const f = await boot({ withKey: false })
  f.provider.displayed.clear()
  await f.apply({ action: 'save-key', key: KEY })
  expect(await loaded(f)).toMatchObject({ voices: [], voicesState: 'ready' })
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
