import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { CallToolResultSchema } from '@modelcontextprotocol/sdk/types.js'
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { parseRepoPluginList } from '../src/main/plugins/catalogue/repo-list'
import { pluginBrokerBinding } from '../src/main/plugins/lifecycle/broker-binding'
import { openManagedPluginRoute, type ManagedPluginRoute } from '../src/main/plugins/managed-transport'
import { createPluginNodeHost, type PluginNodeProcess } from '../src/main/plugins/node-host'
import { createPluginToolBroker } from '../src/main/plugins/tool-broker'
import { cleanupLifecycleFixtures, fixture } from './plugin-lifecycle-fixtures'
import { prepareRuntime, startOnNodeHost } from './plugin-third-package-runtime'

if (process.env.RUNNER_ENVIRONMENT !== 'github-hosted' || process.env.GITHUB_ACTIONS !== 'true')
  throw new Error('The published plugin check is hosted only.')

const windows = process.platform === 'win32'
if ((!windows && process.platform !== 'darwin') || process.arch !== (windows ? 'x64' : 'arm64'))
  throw new Error('This check uses published Windows x64 and Mac arm64 archives.')

const target = { os: windows ? 'win32' : 'darwin', cpu: windows ? 'x64' : 'arm64' } as const
const publicMain = '2f87a292e714363ae25e09d99adb26b8cd3f2350'
const cases = [
  ['chrome', 'bfafa9b10f62c17d9949608278fdfdf2c76a1c77', '0.1.43', '0.1.45', 'list_browser_profiles', null],
  ['elevenlabs', '0e17c07704214d76bc199d35d7e1b91922b8822a', '0.1.3', '0.1.5', 'list_voices', /key is missing/i],
  ['whatsapp', '3710a858bf1f40dfb388020fcdcad4b5319d99d2', '0.1.26', '0.1.28', 'list_chats', /Reading WhatsApp is turned off/i],
  ...(windows ? [] : [
    ['google', '5971cb58b1f18596892785085ec6c1d1629447b0', '0.1.1', '0.1.2', 'list_accounts', null] as const,
  ]),
] as const

function catalogue(commit: string, id: string) {
  const raw = JSON.parse(execFileSync('git', ['show', `${commit}:plugins/catalogue-v2.json`], {
    cwd: resolve(__dirname, '../../..'),
    encoding: 'utf8',
  }))
  const selected = raw.entries.find((entry: { id: string }) => entry.id === id)
  expect(selected).toBeDefined()
  return parseRepoPluginList(Buffer.from(JSON.stringify({ ...raw, entries: [selected] })), target, '0.2.93')
}

afterEach(cleanupLifecycleFixtures)

it.each(cases)('installs, calls, updates and calls the published %s', async (id, prior, before, after, toolName, expectedReply) => {
  const initial = catalogue(prior, id)
  const updated = catalogue(publicMain, id)
  expect(initial.releases[0]?.version).toBe(before)
  expect(updated.releases[0]?.version).toBe(after)
  const downloads: string[] = []
  const f = await fixture({
    target,
    names: { [id]: id },
    catalogue: { bytes: initial.bytes },
    repoCatalogueSha256: initial.sha256,
    refreshCatalogue: async () => ({
      catalogue: { bytes: updated.bytes },
      repoCatalogueSha256: updated.sha256,
      names: { [id]: id },
    }),
    download: async (release, signal) => {
      const prefix = `https://github.com/brocrew/brocrew-plugin-${id}/releases/download/v${release.version}/`
      expect(release.archive.url.startsWith(prefix)).toBe(true)
      expect([before, after]).toContain(release.version)
      const response = await fetch(release.archive.url, { signal })
      expect(response.ok).toBe(true)
      const archive = Buffer.from(await response.arrayBuffer())
      expect(archive.length).toBe(release.archive.size)
      downloads.push(release.version)
      return archive
    },
  }, id)
  const children: PluginNodeProcess[] = []
  const host = createPluginNodeHost({ root: join(f.root, 'node-host'), runtime: await prepareRuntime(), readyMs: 20_000 })
  f.opts.runtime.start = startOnNodeHost(host, children)
  const workspace = f.local.sink.workspaceId

  const call = async (version: string) => {
    const [view] = f.controller.agentAttachments(workspace)
    expect(view?.installation.release.version).toBe(version)
    const binding = await pluginBrokerBinding(view!)
    const broker = createPluginToolBroker({
      ...binding,
      binding: { pluginId: id, installId: view!.installation.installId, epoch: view!.runId },
      reservedNamespace: 'brobot',
      hostToolNames: [],
      occupiedNamespaces: [],
      occupiedQualifiedNames: [],
    })
    const client = new Client({ name: 'published-plugin-qualification', version: '1' })
    let route: ManagedPluginRoute | undefined
    try {
      const agent = broker.owner.grantAgent(broker.owner.attach(workspace), 'fictional-agent')
      route = await openManagedPluginRoute(broker, agent, undefined, undefined, {
        workspace,
        conversation: 'fixture-conversation',
        label: 'Fixture conversation',
        agent: { slug: 'fixture-agent', name: 'Fixture agent' },
      })
      await client.connect(new StreamableHTTPClientTransport(new URL(route.server.url), {
        requestInit: { headers: { Authorization: `Bearer ${route.server.capability}` } },
      }))
      const tool = (await client.listTools()).tools.find(({ name }) => name === toolName)
      expect(tool).toBeDefined()
      const answer = CallToolResultSchema.parse(
        await client.callTool({ name: tool!.name, arguments: {} }, undefined, { timeout: 20_000 }),
      )
      expect(answer.content.length).toBeGreaterThan(0)
      const text = answer.content.filter((item) => item.type === 'text').map((item) => item.text).join('\n')
      if (expectedReply) expect(text).toMatch(expectedReply)
      else {
        expect(answer.isError).not.toBe(true)
        if (id === 'google') expect(JSON.parse(text)).toEqual({ accounts: [] })
        else expect(Array.isArray(JSON.parse(text))).toBe(true)
      }
      return { version, run: view!.runId, outcome: expectedReply ? text : 'local result' }
    } finally {
      try {
        await client.close()
      } finally {
        await route?.close()
        broker.owner.invalidate()
      }
    }
  }
  try {
    const install = await f.controller.prepareMutation(f.handle, 'install', id, initial.releases[0]!.archive.sha256, initial.sha256)
    await f.controller.installPrepared(f.handle, id, install)
    const first = await call(before)
    await f.controller.refreshCatalogue(updated.sha256)
    const update = await f.controller.prepareMutation(f.handle, 'update', id, updated.releases[0]!.archive.sha256, updated.sha256)
    await f.controller.updatePrepared(f.handle, id, update)
    const second = await call(after)
    expect(second.run).not.toEqual(first.run)
    expect([...new Set(downloads)]).toEqual([before, after])
    const path = process.env.PUBLISHED_PLUGIN_RECEIPT
    if (path) {
      const current = JSON.parse(readFileSync(path, 'utf8'))
      writeFileSync(path, JSON.stringify([...current, {
        id, toolName, before, after, first: first.outcome, second: second.outcome,
        oldDigest: initial.releases[0]!.archive.sha256, newDigest: updated.releases[0]!.archive.sha256,
      }], null, 2) + '\n')
    }
  } finally {
    await f.controller.drain()
    expect(await host.stop()).toEqual({ exited: true })
  }
}, 240_000)
