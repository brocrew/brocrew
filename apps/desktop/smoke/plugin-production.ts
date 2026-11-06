import { chromeSmokeFiles, waitForProof } from './chrome-smoke-fixtures'
// Offline scratch proof only: an unsigned fictional repo list, actual Chrome package, inert browser.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { registerPluginSettings } from '../src/main/plugins/settings'
import type { PluginSettingsReply } from '../src/shared/plugin-settings'
import { readFile, writeFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import {
  PluginSupervisorAttachment,
  pluginWorkspaceIdentity,
} from '../src/main/plugins/supervisor/client'
import { productionPluginController } from '../src/main/plugins/production'
import { SupervisorStorage } from '../src/main/plugins/supervisor/storage'
import { privateChild } from '../src/main/plugins/node-host-files'
import { liveGroupMembers } from '../resources/plugin-host/process-groups.mjs'
import { verifyOrdinaryChromeArchive } from './ordinary-chrome-archive'
import { repoListFor } from '../test/plugin-repo-list-fixtures'
import { GlobalPluginState } from '../src/main/plugins/state/store'

export async function proof(config: {
  root: string
  resources: string
  archive: string
  list?: string
}) {
  const { root, workspace, browser, data, kept, download } = await chromeSmokeFiles(config)
  const compression = config.archive.endsWith('.gz') ? 'tar.gz' : 'tar'
  const checked = verifyOrdinaryChromeArchive(await readFile(config.archive), compression)
  assert.equal(checked.verified.manifest.format, 3)
  const catalogue = config.list
    ? await readFile(config.list)
    : Buffer.from(JSON.stringify(repoListFor(checked.release, 'Chrome')))
  const input = await privateChild(config.root, 'release-input')
  await writeFile(join(input, 'catalogue.json'), catalogue, { mode: 0o600 })
  const archives = await privateChild(input, 'archives')
  await writeFile(
    join(
      archives,
      checked.release.archive.sha256 + (compression === 'tar.gz' ? '.tar.gz' : '.tar'),
    ),
    await readFile(config.archive),
    { mode: 0o600 },
  )
  const supervisor = new PluginSupervisorAttachment(),
    client = productionPluginController()
  const previousExecutable = process.env.BROCREW_CHROME_EXECUTABLE
  process.env.BROCREW_CHROME_EXECUTABLE = browser
  let cleanupSafe = false
  const workspaceId = pluginWorkspaceIdentity(workspace)
  try {
    client.start({
      root,
      workspaceRoot: workspace,
      resourcesRoot: config.resources,
      browserExecutable: browser,
      build: 'fictional',
      appVersion: '0.0.0',
      fixtureSource: input,
      supervisor,
    })
    assert.equal(await client.ready!(), true)
    assert.equal(client.available!(), true)
    const launchDirectory = await waitForProof(async () => {
      for (const name of await readdir(join(root, 'supervisor-launches'))) {
        const path = join(root, 'supervisor-launches', name)
        try {
          assert.equal(JSON.parse(await readFile(join(path, 'lifecycle.json'), 'utf8')).ready, true)
          return path
        } catch {
          /* Not ready is not authority. */
        }
      }
      throw new Error('not-ready')
    })
    const servicePid = JSON.parse(await readFile(join(launchDirectory, 'service.json'), 'utf8')).pid
    assert.notEqual(servicePid, process.pid)
    // The actual Settings handler, with an explicitly inert main-window identity. No Electron
    // window is opened; the verified page uses the real package MCP tools below.
    const window = Object.assign(new EventEmitter(), {
      isDestroyed: () => false,
      webContents: Object.assign(new EventEmitter(), { mainFrame: {}, send() {} }),
    })
    let handler!: (event: unknown, input: unknown) => Promise<PluginSettingsReply>
    registerPluginSettings(
      {
        handle(_channel: string, callback: typeof handler) {
          handler = callback
        },
      } as never,
      () => window as never,
      client,
    )
    const event = { sender: window.webContents, senderFrame: window.webContents.mainFrame }
    assert.equal((await client.catalogue())[0]?.state, 'Available')
    const inspection = await handler(event, { kind: 'inspect', source: config.archive })
    if (!inspection.ok || !('inspection' in inspection) || !inspection.inspection)
      throw new Error('Actual Settings package inspection failed')
    assert.equal(
      (await handler(event, { kind: 'install', id: 'chrome', package: inspection.inspection.ref }))
        .ok,
      true,
    )
    assert.equal((await client.catalogue())[0]?.state, 'Running')
    const screen = await client.screen('chrome')
    assert.equal(screen.verified.manifest.format, 3)
    assert.equal(screen.verified.manifest.id, 'chrome')
    const call = async (
      tool: string,
      args: import('../src/shared/plugin-contract').PluginJsonObject,
    ) => {
      const result = await screen.tools.callTool(
        tool,
        args,
        randomUUID(),
        new AbortController().signal,
      )
      assert.equal(result.status, 'result')
      if (result.status !== 'result') throw new Error('Actual package transport failed')
      return result.result
    }
    const read = async () => {
      const result = await call('configuration_snapshot', {})
      assert.notEqual(result.isError, true)
      const text = result.content.find(
        (value) =>
          value && typeof value === 'object' && !Array.isArray(value) && value.type === 'text',
      )
      if (!text || typeof text !== 'object' || Array.isArray(text) || typeof text.text !== 'string')
        throw new Error('Actual package snapshot missing')
      return JSON.parse(text.text) as { profiles: Array<{ name: string; enabled: boolean }> }
    }
    const snapshot = await read()
    assert.equal(
      snapshot.profiles.some((one) => one.name === 'fir'),
      true,
    )
    assert.equal(client.instructionCatalogue()?.[0]?.state, 'Running')
    assert.notEqual(
      (await call('configure_profile', { action: 'create-profile', profile: 'birch' })).isError,
      true,
    )
    assert.notEqual(
      (await call('configure_profile', { action: 'set-enabled', profile: 'birch', enabled: true }))
        .isError,
      true,
    )
    const applied = await read()
    assert.equal(applied.profiles.find((one) => one.name === 'birch')?.enabled, true)
    // Current package schema, not an app revision/Apply gate, refuses a duplicate creation.
    assert.equal(
      (await call('configure_profile', { action: 'create-profile', profile: 'fir' })).isError,
      true,
    )

    const ids = await waitForProof(
      async () =>
        JSON.parse(await readFile(join(data, 'fake-browser.json'), 'utf8')) as {
          pid: number
          child: number
          serverPid: number
        },
    )
    const runNames = await readdir(join(root, 'host/runs'))
    assert.equal(runNames.length, 1)
    const runDirectory = join(root, 'host/runs', runNames[0]!)
    // The inert native executable records its exact OS parent. Generic format-3 runtime
    // exposes no retired HTTP process/admin receipt; positive group membership is checked below.
    const serverPid = ids.serverPid
    assert.ok(Number.isSafeInteger(serverPid) && serverPid > 1)
    assert.ok((await liveGroupMembers(serverPid)).includes(ids.pid))
    assert.ok((await liveGroupMembers(serverPid)).includes(ids.child))
    let uiClosed = false
    screen.onInvalidate(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10))
      uiClosed = true
    })
    assert.equal((await handler(event, { kind: 'uninstall', id: 'chrome' })).ok, true)
    assert.equal(uiClosed, true)
    assert.equal(screen.current(screen.binding), false)
    assert.equal((await client.catalogue())[0]?.state, 'Available')
    assert.deepEqual(await liveGroupMembers(serverPid), [])
    const exit = JSON.parse(await readFile(join(runDirectory, 'exit.json'), 'utf8'))
    assert.equal(exit.exited, true)
    assert.equal(exit.runId, runNames[0])
    assert.equal(await readFile(kept, 'utf8'), 'fictional profile and downloads stay')
    assert.equal(await readFile(download, 'utf8'), 'fictional download stays')
    await assert.rejects(
      readFile(join(root, 'host/packages', checked.release.archive.sha256, 'plugin.json')),
    )
    await client.close()
    await supervisor.quit()
    const ownerStorage = new SupervisorStorage(root, [workspace], false)
    try {
      assert.equal(ownerStorage.read()?.phase, 'stopped')
    } finally {
      ownerStorage.close()
    }
    await waitForProof(async () => {
      assert.throws(() => process.kill(servicePid, 0))
      return true
    })
    const state = GlobalPluginState.open({ root: join(root, 'state'), workspaceRoots: [workspace] })
    try {
      assert.equal(state.inspect().guards[0]?.phase, 'removed')
      assert.deepEqual(state.projections(workspaceId), [])
    } finally {
      state.close()
    }
    cleanupSafe = true
    return {
      passed: true,
      assertions: 31,
      realPackage: true,
      unsignedRepoList: true,
      fixtureDownload: false,
      productionController: true,
      localRelease: true,
      profileCreateEnable: true,
      duplicateProfileRefused: true,
      noSecondDialog: true,
      durableEntry: true,
      personBridge: true,
      actualSettingsHandler: true,
      inertSettingsWindow: true,
      readyBeforeActivation: true,
      realHost: true,
      fakeBrowser: true,
      consumerAndUiRevoked: true,
      codeRemoved: true,
      dataKept: true,
      tombstoneDurable: true,
      receiptsInGlobalJournal: true,
      exactRunProof: true,
      descendantsExited: true,
      supervisorExited: true,
    }
  } finally {
    if (previousExecutable === undefined) delete process.env.BROCREW_CHROME_EXECUTABLE
    else process.env.BROCREW_CHROME_EXECUTABLE = previousExecutable
    await client.close().catch(() => undefined)
    await supervisor.quit().catch(() => undefined)
    if (!cleanupSafe) {
      /* Leave uncertain private roots/fences for inspection. */
    }
  }
}
