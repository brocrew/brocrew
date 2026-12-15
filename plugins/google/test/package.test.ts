import { fork } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { expect, it } from 'vitest'
import { VERSION } from '../src/app.js'
import { loadConfig } from '../src/config.js'
import { buildGooglePackage } from '../build.mjs'
import { ANA, adminToken, boot, configured, mcpToken, temporary } from './harness.js'
import { FILE_FIELDS_META } from '../../shared/tool-dispatch.js'

const metadata = JSON.parse(fs.readFileSync('plugins/google/manifest-template.json', 'utf8'))

it('derives the server version from release metadata', () => {
  expect(VERSION).toBe(metadata.version)
})

it('requires explicit paths and distinct tokens', () => {
  expect(() => loadConfig({})).toThrow('Plugin unavailable')
  expect(() => loadConfig({ BROCREW_GOOGLE_DATA: 'relative' })).toThrow('Plugin unavailable')
  const config = configured()
  const env = {
    BROCREW_GOOGLE_DATA: config.home,
    BROCREW_GOOGLE_AUTH: path.join(config.home, 'fixture-auth.json'),
  }
  expect(() => loadConfig({ ...env, BROCREW_GOOGLE_PORT: '70000' })).toThrow('Plugin unavailable')
  fs.writeFileSync(env.BROCREW_GOOGLE_AUTH, JSON.stringify({ mcpToken, adminToken: mcpToken }))
  expect(() => loadConfig(env)).toThrow('Plugin unavailable')
  fs.writeFileSync(env.BROCREW_GOOGLE_AUTH, JSON.stringify({ mcpToken: 'short', adminToken }))
  expect(() => loadConfig(env)).toThrow('Plugin unavailable')
  fs.writeFileSync(env.BROCREW_GOOGLE_AUTH, JSON.stringify({ mcpToken, adminToken }))
  expect(() => loadConfig(env)).not.toThrow()
})

it('reads the port before refusing invalid paths', () => {
  expect(() =>
    loadConfig({
      BROCREW_GOOGLE_DATA: 'relative',
      get BROCREW_GOOGLE_PORT() {
        throw new Error('port read')
      },
    }),
  ).toThrow('port read')
})

it.skipIf(process.platform === 'win32')('accepts a linked configuration file', () => {
  const config = configured()
  const linked = path.join(config.home, 'linked-auth.json')
  fs.symlinkSync('fixture-auth.json', linked)
  expect(loadConfig({ BROCREW_GOOGLE_DATA: config.home, BROCREW_GOOGLE_AUTH: linked })).toEqual(
    config,
  )
})

it('answers health with the person’s token only', async () => {
  const f = await boot({ linked: [{ email: ANA }] })
  expect((await f.request('/healthz')).status).toBe(401)
  expect((await f.request('/healthz', mcpToken)).status).toBe(401)
  expect(await f.request('/healthz', adminToken)).toEqual({
    status: 200,
    body: { ok: true, version: VERSION },
  })
})

it('lists every tool with a plain schema that refuses unknown arguments', async () => {
  const f = await boot()
  const tools = (await f.client.listTools()).tools
  expect(tools.map((one) => one.name).sort()).toEqual([
    'drive_create_folder',
    'drive_download',
    'drive_get_file',
    'drive_list',
    'drive_save_file',
    'drive_search',
    'gmail_create_draft',
    'gmail_delete_draft',
    'gmail_download_attachment',
    'gmail_labels',
    'gmail_list_drafts',
    'gmail_read',
    'gmail_search',
    'gmail_update_draft',
    'list_accounts',
  ])
  for (const tool of tools) {
    expect(tool.inputSchema.additionalProperties, tool.name).toBe(false)
    expect(tool.description!.length, tool.name).toBeLessThan(200)
  }
  // The arguments that name files, as the app reads them to copy a server agent's file over.
  expect(tools.filter((one) => one._meta).map((one) => [one.name, one._meta])).toEqual([
    ['gmail_create_draft', { [FILE_FIELDS_META]: ['attachments'] }],
    ['gmail_update_draft', { [FILE_FIELDS_META]: ['attachments'] }],
    ['drive_save_file', { [FILE_FIELDS_META]: ['file'] }],
  ])
})

it('words every line the page shows in the manifest, and bundles a package for each system', async () => {
  const page =
    fs.readFileSync('plugins/google/ui/app.js', 'utf8') +
    fs.readFileSync('plugins/google/ui/index.html', 'utf8')
  const flat = page.replace(/\s+/g, ' ')
  for (const { text } of metadata.ui.texts)
    expect(
      flat.includes(text.replace(/\{account\}/, '${account.email}').replace(/\s+/g, ' ')) ||
        flat.includes(text),
      text,
    ).toBe(true)
  for (const target of [
    { os: 'darwin', cpu: 'arm64' },
    { os: 'win32', cpu: 'x64' },
  ]) {
    const out = path.join(temporary(), 'out')
    const release = await buildGooglePackage(out, 'a'.repeat(40), target)
    const manifest = JSON.parse(fs.readFileSync(path.join(out, 'package/plugin.json'), 'utf8'))
    expect(release).toMatchObject({ id: 'google', version: VERSION })
    expect(manifest.platforms).toEqual([target])
    const files = manifest.files.map((one: { path: string }) => one.path)
    expect(files).toEqual(
      expect.arrayContaining([
        'server.mjs',
        ...metadata.ui.assets.map((one: { path: string }) => one.path),
      ]),
    )
    for (const asset of metadata.ui.assets) expect(files).toContain(asset.path)
    expect(files.filter((one: string) => /\.(node|exe|dylib)$/.test(one))).toEqual([])
  }
})

it('runs the built server: it reports its port and answers the person’s routes', async () => {
  const out = path.join(temporary(), 'out')
  await buildGooglePackage(out, 'c'.repeat(40))
  const config = configured()
  const child = fork(path.join(out, 'package/server.mjs'), [], {
    env: {
      ...process.env,
      BROCREW_GOOGLE_DATA: config.home,
      BROCREW_GOOGLE_AUTH: path.join(config.home, 'fixture-auth.json'),
      BROCREW_GOOGLE_PORT: '0',
      BROCREW_PLUGIN_RUN_ID: 'fictional-run',
    },
    stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
  })
  try {
    const hello = await new Promise<{ type: string; runId: string; port: number }>(
      (resolve, reject) => {
        child.once('message', (m) => resolve(m as never))
        child.once('exit', () => reject(new Error('the built server stopped')))
      },
    )
    expect(hello).toMatchObject({ type: 'listening', runId: 'fictional-run' })
    const reply = await fetch(`http://127.0.0.1:${hello.port}/v1/configuration`, {
      headers: { authorization: `Bearer ${adminToken}` },
    })
    expect(await reply.json()).toMatchObject({ accounts: [], signIn: { waiting: false } })
  } finally {
    const gone = new Promise((resolve) => child.once('exit', resolve))
    child.kill('SIGTERM')
    await gone
  }
})
