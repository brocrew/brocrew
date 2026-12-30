import { packageTestHelpers } from '../../shared/test/package-helpers.mjs'
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { createServer } from 'node:net'
import { once } from 'node:events'
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { loadConfig } from '../src/config.js'
import { startAgentChrome, VERSION } from '../src/app.js'
import { createProfileStore } from '../src/profiles/store.js'
import { HELPER_FILES } from '../src/browser/brocrewHelper.js'
import { silentLogger } from '../src/logger.js'
import { FakeBrowser, FakePage, asPage } from './fakes.js'
import { FILE_FIELDS_META } from '../../shared/tool-dispatch.js'

vi.mock('playwright-core', () => ({
  chromium: {
    launch: () => {
      throw new Error('Real Chrome is forbidden in these tests')
    },
    launchPersistentContext: () => {
      throw new Error('Real Chrome is forbidden in these tests')
    },
  },
}))
const { cleanup, temporary, requestFor, connectClient } = packageTestHelpers('fictional-chrome-')
afterEach(async () => {
  for (const fn of cleanup.splice(0).reverse()) await fn()
})
const mcpToken = 'fictional-mcp-'.repeat(8)
const adminToken = 'fictional-person-'.repeat(8)
function configured() {
  const home = temporary()
  const authPath = path.join(home, 'fixture-auth.json')
  fs.writeFileSync(authPath, JSON.stringify({ mcpToken, adminToken }), { mode: 0o600 })
  return loadConfig({ BROCREW_CHROME_DATA: home, BROCREW_CHROME_AUTH: authPath })
}
async function boot(start = startAgentChrome) {
  const config = configured(),
    store = createProfileStore({ home: config.home }),
    browser = new FakeBrowser(store.dirOf)
  const server = await start(config, { browser, store, logger: silentLogger })
  cleanup.push(() => server.close())
  const port = (server.httpServer.address() as { port: number }).port
  const url = `http://127.0.0.1:${port}`
  const request = requestFor(url)
  return { config, store, browser, server, url, request }
}
describe('private Chrome package', () => {
  it('derives the server version from release metadata', () => {
    const metadata = JSON.parse(fs.readFileSync('plugins/chrome/manifest-template.json', 'utf8'))
    expect(VERSION).toBe(metadata.version)
  })
  // One build writes its package at the artifact's root; the release writes one per target. Each
  // target is its own test, so each has its own time and a failure names the target.
  const TARGETS = ['.', 'chrome-darwin-arm64', 'chrome-win32-x64']
  const packageOf = (name: string) =>
    path.join(process.env.BROCREW_CHROME_TEST_ARTIFACT ?? '', name, 'package')
  const hasBuild = (name: string) => fs.existsSync(path.join(packageOf(name), 'plugin.json'))
  it('the artifact holds at least one build', () => {
    expect(
      process.env.BROCREW_CHROME_TEST_ARTIFACT,
      'Build a fresh artifact and set BROCREW_CHROME_TEST_ARTIFACT',
    ).toBeTruthy()
    expect(TARGETS.some(hasBuild)).toBe(true)
  })
  it.each(TARGETS.filter(hasBuild))(
    'the built archive (%s) reports exactly its manifest version in authenticated health and MCP initialization',
    async (name) => {
      const folder = packageOf(name)
      const manifest = JSON.parse(fs.readFileSync(path.join(folder, 'plugin.json'), 'utf8'))
      // Every target ships exactly the helper files the server checks before loading them.
      expect(
        manifest.files
          .filter((file: { path: string }) => file.path.startsWith('helper/'))
          .map((file: { path: string }) => file.path),
      ).toEqual(HELPER_FILES.map((file) => `helper/${file.name}`))
      for (const file of HELPER_FILES) {
        const bytes = fs.readFileSync(path.join(folder, 'helper', file.name))
        expect(createHash('sha256').update(bytes).digest('hex')).toBe(file.sha256)
        expect(manifest.files).toContainEqual({
          path: `helper/${file.name}`,
          type: 'file',
          size: bytes.length,
          sha256: file.sha256,
        })
      }
      const built = await import(pathToFileURL(path.join(folder, 'server.mjs')).href)
      const { url, request } = await boot(built.startAgentChrome)
      const health = await request('/healthz', adminToken)
      expect(health.status).toBe(200)
      expect.soft(health.body).toMatchObject({ ok: true, version: manifest.version })
      const client = new Client({ name: 'fictional-release-version', version: '1' })
      cleanup.push(() => client.close())
      await client.connect(
        new StreamableHTTPClientTransport(new URL(url + '/mcp'), {
          requestInit: { headers: { Authorization: `Bearer ${mcpToken}` } },
        }),
      )
      expect(client.getServerVersion()?.version).toBe(manifest.version)
    },
  )
  it('reports the real startup cause when the packaged server cannot bind its port', async () => {
    const artifact = process.env.BROCREW_CHROME_TEST_ARTIFACT
    expect(artifact, 'Build a fresh artifact and set BROCREW_CHROME_TEST_ARTIFACT').toBeTruthy()
    const entry = ['.', 'chrome-darwin-arm64', 'chrome-win32-x64']
      .map((name) => path.join(artifact!, name, 'package', 'server.mjs'))
      .find((file) => fs.existsSync(file))
    expect(entry).toBeDefined()
    const occupied = createServer()
    occupied.listen(0, '127.0.0.1')
    await once(occupied, 'listening')
    try {
      const config = configured()
      const child = spawnSync(process.execPath, [entry!], {
        encoding: 'utf8',
        timeout: 3000,
        windowsHide: true,
        env: {
          ...process.env,
          BROCREW_CHROME_DATA: config.home,
          BROCREW_CHROME_AUTH: config.authPath,
          BROCREW_CHROME_PORT: String((occupied.address() as { port: number }).port),
          BROCREW_CHROME_SHARED: undefined,
          MCP_BIND_HOST: undefined,
        },
      })
      expect(child.error).toBeUndefined()
      expect(child.status, child.stderr).toBe(1)
      expect(child.stderr).toContain('agent-chrome: cannot start:')
      expect(child.stderr).toContain('EADDRINUSE')
    } finally {
      await new Promise<void>((resolve, reject) =>
        occupied.close((error) => (error ? reject(error) : resolve())),
      )
    }
  })
  it('requires explicit paths and distinct auth, with no workspace fallback', () => {
    expect(() => loadConfig({})).toThrow('Plugin unavailable')
    expect(() => loadConfig({ BROCREW_CHROME_DATA: 'relative' })).toThrow('Plugin unavailable')
    expect(() =>
      loadConfig({
        BROCREW_CHROME_DATA: 'relative',
        get BROCREW_CHROME_PORT() {
          throw new Error('port read before paths')
        },
      }),
    ).toThrow('Plugin unavailable')
    const config = configured()
    expect(config.workspace).toBe(path.join(config.home, 'files'))
    expect(config.downloadsRoot).toBe(path.join(config.home, 'downloads'))
    fs.writeFileSync(config.authPath, JSON.stringify({ mcpToken, adminToken: mcpToken }))
    expect(() =>
      loadConfig({ BROCREW_CHROME_DATA: config.home, BROCREW_CHROME_AUTH: config.authPath }),
    ).toThrow('Plugin unavailable')
  })
  it('accepts only an absolute host-selected browser executable', () => {
    const config = configured()
    const env = { BROCREW_CHROME_DATA: config.home, BROCREW_CHROME_AUTH: config.authPath }
    expect(
      loadConfig({ ...env, BROCREW_CHROME_EXECUTABLE: path.join(config.home, 'fictional-browser') })
        .browser?.executablePath,
    ).toBe(path.join(config.home, 'fictional-browser'))
    expect(() =>
      loadConfig({ ...env, BROCREW_CHROME_EXECUTABLE: 'fictional-relative-browser' }),
    ).toThrow('Plugin unavailable')
  })
  it('refuses a linked auth file and accepts ordinary readable auth', () => {
    const config = configured(),
      link = path.join(config.home, 'linked.json')
    fs.symlinkSync(config.authPath, link)
    expect(() =>
      loadConfig({ BROCREW_CHROME_DATA: config.home, BROCREW_CHROME_AUTH: link }),
    ).toThrow('Plugin unavailable')
    if (process.platform !== 'win32') {
      fs.chmodSync(config.home, 0o755)
      fs.chmodSync(config.authPath, 0o644)
      expect(() =>
        loadConfig({ BROCREW_CHROME_DATA: config.home, BROCREW_CHROME_AUTH: config.authPath }),
      ).not.toThrow()
      expect(fs.statSync(config.home).mode & 0o777).toBe(0o755)
      expect(fs.statSync(config.authPath).mode & 0o777).toBe(0o644)
    }
  })
  it('authenticates health and admin separately from tools, and refuses browser origins', async () => {
    const { request } = await boot()
    expect((await request('/healthz')).status).toBe(401)
    expect((await request('/v1/profiles', mcpToken)).status).toBe(401)
    expect((await request('/v1/tabs', mcpToken)).status).toBe(401)
    expect((await request('/mcp', adminToken, {})).status).toBe(401)
    expect((await request('/healthz', adminToken)).status).toBe(200)
    expect(
      (await request('/v1/profiles', adminToken, undefined, 'https://fictional.invalid')).status,
    ).toBe(403)
  })
  it('tool discovery and use work independently of the enabled flag', async () => {
    const { request, browser, url } = await boot()
    expect((await request('/v1/profiles', mcpToken, { name: 'fern' })).status).toBe(401)
    expect((await request('/v1/profiles', adminToken, { name: 'fern' })).status).toBe(201)
    const client = new Client({ name: 'fictional-agent', version: '1.0.0' })
    const transport = new StreamableHTTPClientTransport(new URL(url + '/mcp'), {
      requestInit: { headers: { authorization: `Bearer ${mcpToken}` } },
    })
    await connectClient(client, transport)
    const tools = await client.listTools()
    expect(tools.tools.some((tool) => tool.name === 'open_tab')).toBe(true)
    // The one argument that names files, as the app reads it to copy a server agent's file over.
    const declaring = tools.tools.filter((tool) => tool._meta?.[FILE_FIELDS_META])
    expect(declaring.map((tool) => [tool.name, tool._meta![FILE_FIELDS_META]])).toEqual([
      ['upload_file', ['paths']],
    ])
    const beforeFlag = await client.callTool({
      name: 'open_tab',
      arguments: { profile: 'fern', url: 'https://fictional.invalid/' },
    })
    expect(JSON.stringify(beforeFlag)).toContain('https://fictional.invalid/')
    expect(browser.launches).toEqual([{ profile: 'fern' }])
    expect((await request('/v1/profiles/fern/flags', adminToken, { enabled: true })).status).toBe(
      200,
    )
    const result = await client.callTool({
      name: 'open_tab',
      arguments: { profile: 'fern', url: 'https://fictional.invalid/' },
    })
    expect(JSON.stringify(result)).toContain('t')
    expect(browser.launches).toEqual([{ profile: 'fern' }])
    expect((await request('/v1/profiles/fern/open', adminToken, {})).status).toBe(202)
    expect(browser.launches.at(-1)).toEqual({ profile: 'fern' })
    const duringWindow = await client.callTool({
      name: 'open_tab',
      arguments: { profile: 'fern', url: 'https://fictional.invalid/shared' },
    })
    expect(JSON.stringify(duringWindow)).toContain('https://fictional.invalid/shared')
    browser.endWindow('fern')
    expect((await request('/v1/profiles/fern/flags', adminToken, { enabled: false })).status).toBe(
      200,
    )
    expect(browser.state('fern')).toBeNull()
  })
  it('the person turns the BroCrew helper on independently of the enabled flag', async () => {
    const { request, browser, store } = await boot()
    store.create('birch', 'panel')
    store.setHelper('birch', 'off')
    expect((await request('/v1/profiles/birch/helper', mcpToken, {})).status).toBe(401)
    expect((await request('/v1/profiles/birch/helper', adminToken, {})).status).toBe(200)
    expect(store.get('birch')?.helper).toBe('turning-on')
    store.setFlags('birch', { enabled: true })
    expect((await request('/v1/profiles/birch/helper', adminToken, { on: true })).status).toBe(400)
    const turned = await request('/v1/profiles/birch/helper', adminToken, {})
    expect(turned.status).toBe(200)
    expect(turned.body).toMatchObject({ profile: { name: 'birch', helperOff: false } })
    // Recorded first, so it holds even while this profile is closed.
    expect(store.get('birch')?.helper).toBe('turning-on')
    expect(browser.helperTurnedOn).toEqual(['birch', 'birch'])
  })
  it('returns bounded typed tabs, excludes expired generations and strips URL credentials/query', async () => {
    const { request, browser, server, store } = await boot()
    store.create('willow', 'panel')
    store.setFlags('willow', { enabled: true })
    const { generation } = await browser.ensure('willow')
    const page = new FakePage()
    page.urlValue = 'https://fictional:madeup@fictional.invalid/path?q=private#part'
    server.tabs.add('willow', generation, asPage(page))
    const reply = await request('/v1/tabs', adminToken)
    expect(reply.status).toBe(200)
    expect(reply.body.tabs).toEqual([
      {
        id: expect.any(String),
        profile: 'willow',
        url: 'https://fictional.invalid/path',
        title: 'Title',
      },
    ])
    await browser.close('willow')
    expect((await request('/v1/tabs', adminToken)).body.tabs).toEqual([])
  })
})
