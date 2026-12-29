import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { WorkspacePluginAttachments } from '../src/main/plugins/attachments'
import { readPluginInstructions, withoutToolsOf } from '../src/main/plugins/instructions'
import type { SpeakingPlugin, Spoken } from '../src/main/plugins/lifecycle/speaking'
import type { PluginSettingsController } from '../src/main/plugins/settings'
import { SpeakingService } from '../src/main/speaking/service'
import { SpeechFiles } from '../src/main/speech/on-its-way'

const plugin = (id: string, used: boolean | null, ready = true): SpeakingPlugin => ({
  id,
  name: id.toUpperCase(),
  note: `Text goes to ${id}.`,
  used,
  ready,
})
const shown = ({ id, name, note }: SpeakingPlugin) => ({ id, name, note })
const AGENT = { slug: 'fictional-baker', name: 'Mira' }
const homes: string[] = []
afterEach(() => homes.splice(0).forEach((home) => rmSync(home, { recursive: true, force: true })))

function computer(
  there: SpeakingPlugin[],
  speak?: PluginSettingsController['speak'],
  silentOnes: string[] = [],
  beside?: { readonly home: string },
) {
  const home = mkdtempSync(join(tmpdir(), 'who-speaks-'))
  homes.push(home)
  // Two workspaces of one computer share its settings.
  const settings = join(beside?.home ?? home, 'settings.json')
  const folder = join(home, 'on-its-way')
  const plugins = { there }
  const open = () => {
    const list = vi.fn(async (met: readonly string[]) => ({
      complete: true,
      installed: [...new Set([...silentOnes, ...plugins.there.map(({ id }) => id)])],
      plugins: plugins.there.map((one) =>
        met.includes(one.id) ? { ...one, used: null, ready: true } : one,
      ),
    }))
    const service = new SpeakingService(
      new SpeechFiles(folder),
      settings,
      join(home, 'speaking.json'),
      { speakingPlugins: list, speak },
      () => {},
    )
    return service
  }
  /** The app started, and has heard from its plugins. */
  const started = async () => {
    const service = open()
    await vi.waitFor(() => expect(service.state().plugins).not.toBeNull())
    return service
  }
  return { home, settings, folder, plugins, started }
}

it('keeps a plugin that agents already spoke through', async () => {
  const [old, other] = [plugin('aster', true), plugin('zinnia', false)]
  const service = await computer([other, old]).started()
  expect(service.state()).toEqual({
    chosen: shown(old),
    plugins: [shown(other), shown(old)],
    decided: true,
  })
  expect(service.silent()).toEqual(['zinnia'])
})

it('chooses it also when an update brings it later, at the next question', async () => {
  // Before the update the plugin is there, and does not offer to speak.
  const c = computer([], undefined, ['aster'])
  const service = await c.started()
  expect(service.state()).toMatchObject({ chosen: null, plugins: [], decided: false })
  c.plugins.there = [plugin('aster', true)]
  service.state()
  await vi.waitFor(() => expect(service.state().chosen?.id).toBe('aster'))
})

it('leaves it to the person when a plugin was installed later, also with a voice at once', async () => {
  const c = computer([plugin('chrome', false)])
  await c.started()
  c.plugins.there = [plugin('chrome', false), plugin('aster', true)]
  const service = await c.started()
  expect(service.state()).toMatchObject({ chosen: null, decided: false })
})

it('leaves it to the person when no agent spoke through the plugin before', async () => {
  const c = computer([plugin('aster', false)])
  let service = await c.started()
  expect(service.state()).toMatchObject({ chosen: null, decided: false })
  expect(service.silent()).toEqual([])
  c.plugins.there = [plugin('aster', true)]
  service = await c.started()
  expect(service.state()).toMatchObject({ chosen: null, decided: false })
})

it('asks again as long as the plugin could not say it', async () => {
  const c = computer([plugin('aster', null)])
  expect((await c.started()).state().decided).toBe(false)
  c.plugins.there = [plugin('aster', true)]
  expect((await c.started()).state().chosen?.id).toBe('aster')
})

it('keeps the person’s choice, and gives agents nothing of the others', async () => {
  const c = computer([plugin('aster', true), plugin('zinnia', false)])
  writeFileSync(c.settings, JSON.stringify({ attention: { signals: false } }))
  let service = await c.started()
  service.choose('zinnia')
  expect(service.silent()).toEqual(['aster'])
  service.choose(null)
  expect(service.state()).toMatchObject({ chosen: null, decided: true })
  expect(service.silent()).toEqual(['aster', 'zinnia'])
  service = await c.started()
  expect(service.state()).toMatchObject({ chosen: null, decided: true })
  expect(JSON.parse(readFileSync(c.settings, 'utf8'))).toMatchObject({
    attention: { signals: false },
  })
  expect(() => service.choose('yarrow')).toThrow()
})

it('does not let another plugin speak when the chosen one is removed', async () => {
  const c = computer([plugin('aster', true), plugin('zinnia', false)])
  await c.started()
  c.plugins.there = [plugin('zinnia', false)]
  const service = await c.started()
  expect(service.state()).toMatchObject({ chosen: null, decided: true })
  expect(service.silent()).toContain('zinnia')
})

it('knows at once what was chosen in another BroCrew on this computer', async () => {
  const c = computer([plugin('aster', true), plugin('zinnia', false)])
  const [one, two] = [await c.started(), await c.started()]
  one.choose(null)
  expect(two.state()).toMatchObject({ chosen: null, decided: true })
  expect(two.silent()).toEqual(['aster', 'zinnia'])
})

it.each(['first', 'last'])(
  'keeps a plugin in use where it is, also when a workspace without it starts %s',
  async (when) => {
    const c = computer([plugin('aster', true), plugin('zinnia', false)])
    const other = computer([plugin('zinnia', false)], undefined, [], c)
    if (when === 'last') await c.started()
    expect((await other.started()).state()).toMatchObject({ chosen: null, decided: false })
    expect((await c.started()).state()).toMatchObject({ chosen: { id: 'aster' }, decided: true })
    // Nobody chose for the whole computer yet.
    const there = await other.started()
    expect(there.state()).toMatchObject({ chosen: null, decided: false })
    expect(there.silent()).toEqual([])
    expect(existsSync(c.settings)).toBe(false)
    const here = await c.started()
    expect(here.state().chosen?.id).toBe('aster')
    // A person's choice counts in both.
    there.choose('zinnia')
    expect(here.state()).toMatchObject({ chosen: { id: 'zinnia' }, decided: true })
    expect(here.silent()).toEqual(['aster'])
    here.choose('aster')
    expect(there.state()).toMatchObject({ chosen: null, decided: true })
    expect(there.silent()).toEqual(['zinnia'])
  },
)

it('asks a plugin again for the next message of an agent, until it can speak', async () => {
  const c = computer([plugin('aster', false, false)])
  const service = await c.started()
  expect(service.silent()).toEqual(['aster'])
  c.plugins.there = [plugin('aster', false)]
  service.silent()
  await vi.waitFor(() => expect(service.silent()).toEqual([]))
})

it('takes a plugin that was removed and installed again for a new one', async () => {
  const c = computer([plugin('aster', false), plugin('chrome', false)])
  await c.started()
  c.plugins.there = [plugin('chrome', false)]
  await c.started()
  c.plugins.there = [plugin('aster', true, false), plugin('chrome', false)]
  const service = await c.started()
  expect(service.state()).toMatchObject({ chosen: null, decided: false })
  expect(service.silent()).toEqual(['aster'])
})

it('offers no plugin that cannot speak yet, and gives agents nothing of it', async () => {
  const c = computer([plugin('aster', false, false), plugin('zinnia', false)])
  let service = await c.started()
  expect(service.state()).toMatchObject({ plugins: [{ id: 'zinnia' }], decided: false })
  expect(service.silent()).toEqual(['aster'])
  // Not running, it can't say anything new.
  c.plugins.there = [plugin('aster', null), plugin('zinnia', false)]
  service = await c.started()
  expect(service.state().plugins).toHaveLength(1)
  c.plugins.there = [plugin('aster', false), plugin('zinnia', false)]
  service = await c.started()
  expect(service.state().plugins).toHaveLength(2)
  expect(service.silent()).toEqual([])
  service.choose('aster')
  c.plugins.there = [plugin('aster', false, false), plugin('zinnia', false)]
  service = await c.started()
  expect(service.state().chosen?.id).toBe('aster')
  expect(service.silent()).toEqual(['zinnia'])
})

it('hands the plugin the text as a file, and leaves nothing behind', async () => {
  const given: unknown[] = []
  const answers: Spoken[] = [{ error: null }, { error: 'Fictional trouble.' }, { off: true }]
  const speak = vi.fn(
    async (...asked: Parameters<NonNullable<PluginSettingsController['speak']>>) => {
      given.push([asked[0], readFileSync(asked[1], 'utf8'), asked[2]])
      asked[4]('playing')
      return answers.shift()!
    },
  )
  const c = computer([plugin('aster', false)], speak)
  const service = await c.started()
  const phase = vi.fn()
  const read = () => service.speak('fictional-reading-1', 'aster', 'Bread — خبز', AGENT, phase)
  expect(await read()).toEqual({ ok: true })
  expect(given).toEqual([['aster', 'Bread — خبز', AGENT]])
  expect(phase).toHaveBeenCalledWith('playing')
  expect(await read()).toEqual({ ok: false, error: 'Fictional trouble.' })
  expect(await read()).toEqual({ ok: false, error: null, off: true })
  expect(existsSync(c.folder) ? readdirSync(c.folder) : []).toEqual([])
})

it('ends a text when it is stopped, and all of them when the app closes', async () => {
  const speak = vi.fn(
    (_id: string, _file: string, _agent: unknown, signal: AbortSignal) =>
      new Promise<Spoken>((_, reject) =>
        signal.addEventListener('abort', () => reject(new Error('fictional end'))),
      ),
  )
  const c = computer([plugin('aster', false)], speak)
  const service = await c.started()
  const one = service.speak('fictional-reading-1', 'aster', 'One', AGENT, () => {})
  const two = service.speak('fictional-reading-2', 'aster', 'Two', AGENT, () => {})
  expect(await service.speak('fictional-reading-3', 'aster', 'Three', AGENT, () => {})).toEqual({
    ok: false,
    error: 'Another window is still reading. Try again later.',
  })
  await vi.waitFor(() => expect(speak).toHaveBeenCalledTimes(2))
  service.stop('fictional-reading-1')
  expect(await one).toEqual({ ok: false, error: null })
  service.close()
  expect(await two).toEqual({ ok: false, error: null })
})

it('tells agents that a silent plugin has nothing for them', () => {
  const entry = { state: 'Running', tools: 'unknown', toolHealth: 'ready', service: null } as const
  const entries = [
    { ...entry, id: 'aster', name: 'Aster' },
    { ...entry, id: 'chrome', name: 'Chrome' },
  ]
  const told = (silent: string[], given: typeof entries | null = entries) =>
    readPluginInstructions(withoutToolsOf(() => silent, { instructionCatalogue: () => given }))
  expect(told(['aster'])).toEqual([{ ...entries[0], tools: 'none' }, entries[1]])
  expect(told([])).toEqual(entries)
  expect(told(['aster'], null)).toBeNull()
})

it('takes the tools of a silent plugin from an agent, and gives them back', async () => {
  const route = (pluginId: string) => ({
    name: pluginId,
    url: `http://127.0.0.1:1/${pluginId}`,
    capability: 'c'.repeat(64),
    pluginId,
  })
  const servers = [route('aster'), route('chrome')]
  const value = { format: 2, servers, pending: ['zinnia'], none: ['yarrow'], unknown: false }
  let silent: string[] = ['aster', 'zinnia']
  const source = new WorkspacePluginAttachments(
    { agentRoutes: async () => ({ format: 2, value }) },
    'fictional',
    () => silent,
  ).agent([])
  const quiet = await source.read()
  expect(quiet.servers).toEqual([route('chrome')])
  expect(quiet.plugins).toEqual({
    pending: [],
    none: ['yarrow', 'aster', 'zinnia'],
    unknown: false,
  })
  silent = []
  const heard = await source.read()
  expect(heard.servers).toEqual(servers)
  expect(heard.revision).not.toBe(quiet.revision)
})
