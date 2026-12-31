import { randomBytes } from 'node:crypto'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { expect } from 'vitest'
import { PluginLifecycleController } from '../src/main/plugins/lifecycle/controller'
import { servePersonPluginControl } from '../src/main/plugins/lifecycle/person-control'
import { connectPluginSettings } from '../src/main/plugins/lifecycle/settings-client'
import { pluginSha256 } from '../src/main/plugins/package-digests'
import type { PluginManifest } from '../src/main/plugins/package-schema'
import { cleanupLifecycleFixtures, fixture, projection } from './plugin-lifecycle-fixtures'
import { packageFixture } from './plugin-package-fixtures'

const closers: Array<() => Promise<unknown>> = []
export async function cleanupSpeechPlugins(): Promise<void> {
  for (const close of closers.splice(0).reverse()) await close()
  await cleanupLifecycleFixtures()
}
export type PluginAnswer = (request: IncomingMessage, response: ServerResponse) => void

/** A plugin's own server on this computer, which answers a recording with `answer`. */
export async function pluginServer(
  answer: PluginAnswer,
  readiness: PluginAnswer = (_, response) => json(response, 404, {}),
) {
  const checked: Array<{ method?: string; workspace?: string; authorization?: string }> = []
  const asked: { url?: string; authorization?: string; file: string; agent?: unknown }[] = []
  const server = createServer((request, response) => {
    if (request.url === '/v1/speech-readiness') {
      checked.push({
        method: request.method,
        workspace: request.headers['x-brocrew-workspace'] as string | undefined,
        authorization: request.headers.authorization,
      })
      readiness(request, response)
      return
    }
    let body = ''
    request.on('data', (part) => (body += String(part)))
    request.on('end', () => {
      asked.push({
        url: request.url,
        authorization: request.headers.authorization,
        ...(body === '' ? { file: '' } : (JSON.parse(body) as { file: string })),
      })
      answer(request, response)
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  closers.push(
    () =>
      new Promise((resolve) => {
        server.closeAllConnections()
        server.close(resolve)
      }),
  )
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`
  return { asked, checked, admin: () => ({ url, headers: { Authorization: 'Bearer fictional' } }) }
}
export const json = (response: ServerResponse, status: number, body: unknown) => {
  response.writeHead(status, { 'Content-Type': 'application/json' })
  response.end(JSON.stringify(body))
}

/** An installed plugin that listens or speaks, and an app's own line to the host it runs in. */
export async function connectedPlugin(
  id: string,
  declared: (manifest: PluginManifest) => PluginManifest,
  answer: PluginAnswer,
  readiness?: PluginAnswer,
) {
  const f = await fixture({}, id)
  const plugin = await pluginServer(answer, readiness)
  const pkg = packageFixture({ manifest: declared(f.pkg.manifest) })
  const start = f.opts.runtime.start.bind(f.opts.runtime)
  const controller = await PluginLifecycleController.open({
    ...f.opts,
    catalogue: { bytes: pkg.bytes },
    names: { [id]: 'Fictional Speech' },
    download: async () => pkg.archive,
    runtime: {
      ...f.opts.runtime,
      start: async (spec) => {
        const run = await start(spec)
        return { ...run, ready: async () => ({ ...(await run.ready()), admin: plugin.admin }) }
      },
    },
  })
  const handle = await controller.attach(projection().sink)
  const digest = pkg.release.archive.sha256
  const bytes = pluginSha256(pkg.bytes)
  const prepared = await controller.prepareMutation(handle, 'install', id, digest, bytes)
  await controller.installPrepared(handle, id, prepared)
  await controller.detach(handle)
  // Windows names the line after the key, and test files run side by side.
  const key = randomBytes(32).toString('hex')
  const bridge = await servePersonPluginControl({
    root: f.root,
    key,
    controller,
    read: async () => ({}),
  })
  closers.push(() => bridge.close())
  /** One workspace's app, attached to the plugin host all of them share. */
  const workspace = async () => {
    const client = await connectPluginSettings({
      path: bridge.path,
      personKey: key,
      root: f.root,
      target: f.opts.target,
      catalogue: { bytes: pkg.bytes },
      projection: projection().sink,
      propose() {},
    })
    closers.push(() => client.close())
    return client
  }
  const client = await workspace()
  return {
    plugin,
    client,
    workspace,
    root: f.root,
    /** Settings still reaches the plugins over the same line. */
    lineStands: async () => expect(await client.catalogue()).toMatchObject([{ id }]),
  }
}
