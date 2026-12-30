import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { WorkspacePluginAttachments } from '../src/main/plugins/attachments'
import { readPluginInstructions, withoutToolsOf } from '../src/main/plugins/instructions'
import type { Spoken } from '../src/main/plugins/lifecycle/speaking'
import type { PluginSettingsController } from '../src/main/plugins/settings'
import { SpeakingService } from '../src/main/speaking/service'
import { SpeechFiles } from '../src/main/speech/on-its-way'
import type { SpeechPlugin } from '../src/shared/speech-choice'

const plugin = (id: string): SpeechPlugin => ({
  id,
  name: id.toUpperCase(),
  note: `Text goes to ${id}.`,
})
const AGENT = { slug: 'fictional-baker', name: 'Mira' }
const homes: string[] = []
afterEach(() => homes.splice(0).forEach((home) => rmSync(home, { recursive: true, force: true })))

function computer(
  there: SpeechPlugin[],
  speak?: PluginSettingsController['speak'],
  beside?: { readonly home: string },
) {
  const home = mkdtempSync(join(tmpdir(), 'who-speaks-'))
  homes.push(home)
  // Two workspaces of one computer share its settings.
  const settings = join(beside?.home ?? home, 'settings.json')
  const folder = join(home, 'on-its-way')
  const plugins = { there }
  const starts = () => {
    const speakingPlugins = async () => ({
      complete: true,
      installed: plugins.there.map(({ id }) => id),
      plugins: plugins.there,
    })
    const service = new SpeakingService(
      new SpeechFiles(folder),
      settings,
      { speakingPlugins, speak },
      () => {},
    )
    return service
  }
  /** The app started, and has heard from its plugins. */
  const started = async () => {
    const service = starts()
    await vi.waitFor(() => expect(service.state().plugins).not.toBeNull())
    return service
  }
  return { home, settings, folder, plugins, starts, started }
}

it('leaves it to the person, and lets agents speak through every plugin until then', async () => {
  const both = [plugin('aster'), plugin('zinnia')]
  const service = await computer(both).started()
  expect(service.state()).toEqual({ chosen: null, plugins: both, decided: false })
  expect(service.silent()).toEqual([])
})

it('keeps the person’s choice, and gives agents nothing of the others', async () => {
  const c = computer([plugin('aster'), plugin('zinnia')])
  writeFileSync(c.settings, JSON.stringify({ attention: { signals: false } }))
  let service = await c.started()
  service.choose('zinnia')
  expect(service.state()).toMatchObject({ chosen: { id: 'zinnia' }, decided: true })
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

it('asks for the plugins once an agent starts, where they are not known yet', async () => {
  const c = computer([plugin('aster'), plugin('zinnia')])
  ;(await c.started()).choose('zinnia')
  const service = c.starts()
  expect(service.silent()).toEqual([])
  await vi.waitFor(() => expect(service.silent()).toEqual(['aster']))
})

it('does not let another plugin speak when the chosen one is removed', async () => {
  const c = computer([plugin('aster'), plugin('zinnia')])
  const before = await c.started()
  before.choose('aster')
  c.plugins.there = [plugin('zinnia')]
  const service = await c.started()
  expect(service.state()).toMatchObject({ chosen: null, decided: true })
  expect(service.silent()).toContain('zinnia')
})

it('counts at once in every workspace, also in one without the chosen plugin', async () => {
  const c = computer([plugin('aster'), plugin('zinnia')])
  const [here, there] = [
    await c.started(),
    await computer([plugin('zinnia')], undefined, c).started(),
  ]
  there.choose('zinnia')
  expect(here.state()).toMatchObject({ chosen: { id: 'zinnia' }, decided: true })
  expect(here.silent()).toEqual(['aster'])
  here.choose('aster')
  expect(there.state()).toMatchObject({ chosen: null, decided: true })
  expect(there.silent()).toEqual(['zinnia'])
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
  const c = computer([plugin('aster')], speak)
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
  const c = computer([plugin('aster')], speak)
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
