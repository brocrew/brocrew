import { randomBytes } from 'node:crypto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { pluginSha256 } from '../src/main/plugins/package-digests'
import { parsePluginManifest } from '../src/main/plugins/package-schema'
import { kindsBeforeInstalling, pluginKinds } from '../src/main/plugins/plugin-kinds'
import {
  connectPersonPluginControl,
  servePersonPluginControl,
} from '../src/main/plugins/lifecycle/person-control'
import { connectPluginSettings } from '../src/main/plugins/lifecycle/settings-client'
import { cleanupLifecycleFixtures, fixture, projection } from './plugin-lifecycle-fixtures'
import { manifestFor } from './plugin-package-fixtures'

afterEach(async () => {
  vi.unstubAllGlobals()
  await cleanupLifecycleFixtures()
})

const HEARS = {
  id: 'dictation',
  kind: 'speech.transcribe',
  api: 1,
  optional: true,
  inputs: ['audio'],
}
const SPEAKS = { id: 'read-aloud', kind: 'speech.speak', api: 1, optional: true, inputs: [] }
const NOTES = [
  { id: 'dictation-note', text: 'A fictional sentence.' },
  { id: 'read-aloud-note', text: 'Another fictional sentence.' },
]
/** What a plugin with these jobs adds to its manifest. */
const offering = (hooks: object[], texts: object[] = NOTES) => {
  const manifest = manifestFor()
  return {
    format: 2 as const,
    authors: ['fictional'],
    executor: { kind: 'node' as const, entry: manifest.server!.entry },
    ui: { ...manifest.ui!, texts },
    hooks,
  }
}
const bytesOf = (...offered: Parameters<typeof offering>) =>
  Buffer.from(JSON.stringify({ ...manifestFor(), ...offering(...offered) }))

describe('what a plugin is for', () => {
  const other = { ...SPEAKS, id: 'other', kind: 'fictional.job' }
  it.each([
    ['what it hears and speaks', [SPEAKS, HEARS], NOTES, ['Speech to text', 'Read aloud']],
    ['one of them', [HEARS], NOTES, ['Speech to text']],
    ['nothing when it offers nothing', [], NOTES, []],
    ['nothing for a job the app does not know', [other], NOTES, []],
    ['nothing for a job the app would not give it', [HEARS, SPEAKS], [], []],
  ])('is %s', (_, hooks, texts, words) => {
    expect(pluginKinds(parsePluginManifest(bytesOf(hooks, texts)))).toEqual(words)
  })
})

describe('before installing', () => {
  const manifest = bytesOf([HEARS])
  const AT = 'https://github.com/brocrew/fictional/releases/download/v1/maps'
  const list = () =>
    ({
      releases: [
        {
          id: 'maps',
          archive: { url: AT + '.tar.gz' },
          manifestSha256: pluginSha256(manifest),
        },
      ],
    }) as never
  function serving(answer: () => Response) {
    const asked: string[] = []
    vi.stubGlobal('fetch', async (url: URL) => {
      asked.push(url.href)
      return answer()
    })
    return asked
  }
  const begin = () => kindsBeforeInstalling(new AbortController().signal)

  it('come from the manifest beside the archive, read once', async () => {
    const asked = serving(() => new Response(manifest))
    const kinds = begin()
    const now = list()
    expect(kinds.of(now, 'maps')).toBeUndefined()
    await kinds.read(now, ['maps', 'not-listed'])
    await kinds.read(list(), ['maps'])
    expect(kinds.of(now, 'maps')).toEqual(['Speech to text'])
    expect(asked).toEqual([AT + '.json'])
  })
  it.each([
    ['the release has no such file', () => new Response(null, { status: 404 })],
    ['it is not the one the list names', () => new Response(bytesOf([SPEAKS]))],
  ])('are none when %s, and are looked for again with the next list', async (_, answer) => {
    const asked = serving(answer)
    const kinds = begin()
    const now = list()
    await kinds.read(now, ['maps'])
    await kinds.read(now, ['maps'])
    expect(kinds.of(now, 'maps')).toBeUndefined()
    expect(asked).toHaveLength(1)
    serving(() => new Response(manifest))
    await kinds.read(list(), ['maps'])
    expect(kinds.of(now, 'maps')).toEqual(['Speech to text'])
  })
})

it('an installed plugin’s words reach only an app that asks for them', async () => {
  const f = await fixture({}, 'chrome', offering([HEARS]) as never)
  const key = randomBytes(32).toString('hex')
  const host = await servePersonPluginControl({
    root: f.root,
    key,
    controller: f.controller,
    read: async () => null,
  })
  const app = await connectPluginSettings({
    path: host.path,
    personKey: key,
    root: f.root,
    target: f.opts.target,
    catalogue: f.opts.catalogue,
    projection: projection().sink,
    propose: () => {},
  })
  const older = await connectPersonPluginControl({ path: host.path, key, handle: async () => true })
  try {
    const card = async () => (await app.displayCatalogue!()).cards[0]
    expect(await card()).not.toHaveProperty('kinds')
    const { release, bytes } = f.pkg
    const digests = [release.archive.sha256, pluginSha256(bytes)] as const
    const prepared = await f.controller.prepareMutation(f.handle, 'install', 'chrome', ...digests)
    await f.controller.installPrepared(f.handle, 'chrome', prepared)
    expect(await card()).toMatchObject({ installed: true, kinds: ['Speech to text'] })
    // An older app reads each card strictly, so one more field would cost it the whole list.
    await older.call({ kind: 'attach', workspaceId: projection().sink.workspaceId })
    for (const kind of ['list-display', 'list-actions', 'list-v2'] as const)
      expect(JSON.stringify(await older.call({ kind }))).not.toContain('Speech to text')
  } finally {
    await app.close()
    older.close()
    await host.close()
  }
})
