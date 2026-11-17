import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import {
  observeInstallations,
  readInstalledPluginDescriptor,
} from '../src/main/database/sqlite/lifecycle/plugin-operations'
import { GlobalPluginState } from '../src/main/database/sqlite/lifecycle/plugin-state/state/store'

const roots: string[] = []
const stores: GlobalPluginState[] = []
afterEach(() => {
  for (const state of stores.splice(0)) state.close()
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function fixture() {
  const folder = mkdtempSync(join(tmpdir(), 'fictional-d6-plugin-state-'))
  roots.push(folder)
  const options = { root: join(folder, 'state'), workspaceRoots: [] }
  const state = GlobalPluginState.create(options)
  stores.push(state)
  return { options, state }
}

it('returns plain installation facts through the async operation', async () => {
  const { options } = fixture()
  const snapshot = await observeInstallations(options)
  expect(snapshot).toEqual({ installed: [], pending: null })
  expect(structuredClone(snapshot)).toEqual(snapshot)
})

it('retains the complete async operation lease through failure and releases it afterwards', async () => {
  const { options, state } = fixture()
  const failure = new Error('fictional filesystem operation failed')
  await expect(
    state.withExclusive(async () => {
      await Promise.resolve()
      await expect(observeInstallations(options)).rejects.toMatchObject({ code: 'busy' })
      throw failure
    }),
  ).rejects.toMatchObject({ code: 'corrupt' })
  await expect(observeInstallations(options)).resolves.toEqual({ installed: [], pending: null })
})

it('reads display absence without changing the state files or starting a plugin', async () => {
  const { options } = fixture()
  const names = readdirSync(options.root).sort()
  await expect(readInstalledPluginDescriptor(options, 'fictional-plugin')).resolves.toBeNull()
  expect(readdirSync(options.root).sort()).toEqual(names)
})
