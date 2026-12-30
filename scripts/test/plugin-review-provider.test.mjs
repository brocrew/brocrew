import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, expect, it } from 'vitest'
import {
  PackagedGateRuntime,
  preparePackagedGateHome,
} from '../gates/plugin-v2/provider-fixture.mjs'
import { listProfilesPrompt } from '../gates/plugin-v2/contract.mjs'
import { createProviderTurn } from '../gates/plugin-v2/provider-turn.mjs'
import { project } from '../gates/plugin-v2/projection.mjs'
import { projectReload } from '../gates/plugin-v2/reload-projection.mjs'
import { requireChromeData } from '../gates/plugin-v2/journey.mjs'

const scratchFolders = []
function scratch() {
  const folder = fs.realpathSync.native(
    fs.mkdtempSync(path.join(os.tmpdir(), 'plugin-review-provider-')),
  )
  scratchFolders.push(folder)
  return folder
}

afterEach(() => {
  for (const folder of scratchFolders.splice(0)) fs.rmSync(folder, { recursive: true })
})

it('uses the window runtime door and requires the earned assistant response, with a bounded unresponsive bridge', async () => {
  const calls = [],
    AsyncFunction = Object.getPrototypeOf(async function () {}).constructor
  const runtime = {
    createSession: async (input) => {
      calls.push(input)
      return { sessionId: 'fern-session' }
    },
    send: async (input) => {
      calls.push(input)
    },
    latestHistory: async (input) => {
      calls.push(input)
      return { entries: [{ event: { type: 'assistant_message', text: 'echo: earned title' } }] }
    },
    close: async (input) => {
      calls.push(input)
    },
  }
  const run = {
    cdp: { evaluate: (body) => new AsyncFunction('window', body)({ api: { runtime } }) },
  }
  const turn = await createProviderTurn(run, '/fictional/fern', {
    wait: async (test) => expect(await test()).toBe(true),
  })
  await turn.turn('fixture request', 'earned title')
  await turn.close()
  expect(calls).toEqual([
    {
      provider: 'claude',
      connectionId: 'claude:sign-in',
      approvalMode: 'auto',
      model: 'fake-claude-a',
      cwd: '/fictional/fern',
    },
    { sessionId: 'fern-session', text: 'fixture request' },
    { sessionId: 'fern-session' },
    { sessionId: 'fern-session' },
  ])
  await expect(
    createProviderTurn({ cdp: { evaluate: () => new Promise(() => {}) } }, '/fictional/fern', {
      deadline: 1,
    }),
  ).rejects.toThrow('Gate deadline')
})
it.skipIf(process.platform === 'win32')(
  'creates only an empty private managed home under owned scratch, without sign-in or renewal',
  () => {
    const root = scratch(),
      userData = path.join(root, 'workspace')
    const home = preparePackagedGateHome(root, userData, 'claude', 'fern')
    expect(home.startsWith(userData + path.sep)).toBe(true)
    expect(fs.readdirSync(home)).toEqual([])
    expect(fs.statSync(home).mode & 0o777).toBe(0o700)
    expect(preparePackagedGateHome(root, userData, 'claude', 'fern')).toBe(home)
    expect(fs.readdirSync(home)).toEqual([])
    const outside = scratch()
    expect(() => preparePackagedGateHome(root, outside, 'claude', 'fern')).toThrow()
    expect(() => preparePackagedGateHome(root, userData, '../outside', 'fern')).toThrow()
    fs.symlinkSync(outside, path.join(root, 'linked'))
    expect(() =>
      preparePackagedGateHome(root, path.join(root, 'linked'), 'claude', 'fern'),
    ).toThrow()
    expect(fs.readdirSync(outside)).toEqual([])
  },
)

it('does not invent a Chrome tool response when the packaged agent has no tool route', async () => {
  const folder = scratch()
  const runtime = new PackagedGateRuntime('claude')
  const handle = await runtime.start({ cwd: folder, providerHome: path.join(folder, 'home') })
  await expect(handle.send(listProfilesPrompt)).rejects.toMatchObject({
    providerCategory: 'route-absent',
  })
})

it('rejects changed or missing Chrome data', () => {
  const file = path.join(scratch(), 'download.txt')
  const expected = Buffer.from('retained download')
  fs.writeFileSync(file, expected)
  const pinned = [[file, expected]]
  expect(() => requireChromeData(pinned)).not.toThrow()
  fs.writeFileSync(file, 'changed download')
  expect(() => requireChromeData(pinned)).toThrow(/Chrome profile or download data changed/)
  fs.unlinkSync(file)
  expect(() => requireChromeData(pinned)).toThrow()
})

it('both hosted projections still apply to the app sources', () => {
  const root = scratch()
  const repo = path.join(root, 'repo')
  const sources = [
    'apps/desktop/src/main/index.ts',
    'apps/desktop/src/main/app-window.ts',
    'apps/desktop/src/main/runtime-host-composition.ts',
    'apps/desktop/src/preload/index.ts',
    'apps/desktop/electron.vite.config.ts',
  ]
  for (const source of sources) {
    const target = path.join(repo, source)
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.copyFileSync(fileURLToPath(new URL(`../../${source}`, import.meta.url)), target)
  }
  fs.mkdirSync(path.join(repo, 'scripts/gates'), { recursive: true })
  const gate = new URL('../gates/plugin-v2/', import.meta.url)
  const { modules } = JSON.parse(fs.readFileSync(new URL('reload-inputs.json', gate), 'utf8'))
  const options = { root, appData: path.join(root, 'a'), browser: path.join(root, 'no-browser') }
  project(repo, options).restore()
  projectReload(repo, {
    ...options,
    token: 'a'.repeat(64),
    modules: modules.map((entry) => ({
      ...entry,
      source: fileURLToPath(new URL(`reload-source/${entry.name}`, gate)),
    })),
  }).restore()
})
