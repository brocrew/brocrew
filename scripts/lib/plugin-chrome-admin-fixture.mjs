// Inert test adapter: execute the package's actual route with a fake browser, never Chrome.
import { EventEmitter } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { createRequire } from 'node:module'
import { dirname, resolve, join } from 'node:path'
import { fileURLToPath } from 'node:url'
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const require = createRequire(resolve(root, 'apps/desktop/package.json'))
export async function chromeAdminRouteFixture(directory, { openDelayMs = 0 } = {}) {
  const { build } = require(require.resolve('esbuild', { paths: [require.resolve('vite')] }))
  const bundle = join(directory, 'fictional-admin-route.cjs')
  await build({
    entryPoints: [resolve(root, 'plugins/chrome/src/http/adminRoutes.ts')],
    outfile: bundle,
    platform: 'node',
    format: 'cjs',
    bundle: true,
  })
  const { registerAdminRoutes } = require(bundle)
  const routes = new Map(),
    reads = new Map(),
    launches = [],
    statuses = []
  let state = null
  const profile = { name: 'birch', temporary: false, enabled: true }
  const browser = {
    state: () => state,
    exclusive: (_name, action) => action(),
    async close() {
      state = null
    },
    async ensure(name) {
      launches.push({ profile: name })
      state = { generation: 1 }
    },
  }
  registerAdminRoutes(
    {
      use() {},
      get(path, fn) {
        reads.set(path, fn)
      },
      post(path, fn) {
        routes.set(path, fn)
      },
    },
    {
      tabs: { list: () => [] },
      store: {
        get: (name) => (name === 'birch' ? profile : undefined),
        list: () => [profile],
        setFlags(name, flags) {
          if (name !== 'birch') throw new Error('unexpected fictional profile')
          Object.assign(profile, flags)
        },
      },
      browser,
      opener: {
        async open(name, signal) {
          await browser.ensure(name)
          try {
            if (openDelayMs) await delay(openDelayMs, undefined, { signal })
          } catch (error) {
            await browser.close()
            throw error
          }
        },
      },
      logger: { info() {}, warn() {} },
    },
  )
  async function dispatch(handler, request, signal) {
    let status, body
    const response = Object.assign(new EventEmitter(), {
      locals: {},
      status(value) {
        status = value
        return response
      },
      json(value) {
        body = value
      },
    })
    const disconnected = () => response.emit('close')
    signal?.addEventListener('abort', disconnected, { once: true })
    try {
      await handler(request, response, (error) => {
        throw error
      })
    } finally {
      signal?.removeEventListener('abort', disconnected)
    }
    return { status, body }
  }
  return {
    launches,
    statuses,
    async snapshot() {
      const { body } = await dispatch(reads.get('/v1/profiles'), {})
      return body.profiles[0]
    },
    async request(url, init) {
      if (new URL(url, 'http://127.0.0.1').pathname.endsWith('/configuration') && !init?.method) {
        const { status, body } = await dispatch(reads.get('/v1/configuration'), {})
        return Response.json(body, { status })
      }
      if (
        !['/configuration', '/profiles/birch/open', '/profiles/birch/flags'].includes(
          new URL(url, 'http://127.0.0.1').pathname.replace(/^\/v1/, ''),
        ) ||
        init.method !== 'POST'
      )
        throw new Error('unexpected fictional route')
      const path = new URL(url, 'http://127.0.0.1').pathname.replace(/^\/v1/, '')
      const kind = path.endsWith('/flags') ? 'flags' : 'open'
      const handler = routes.get(
        path === '/configuration' ? '/v1/configuration' : '/v1/profiles/:name/' + kind,
      )
      const { status, body } = await dispatch(
        handler,
        { params: { name: 'birch' }, body: JSON.parse(init.body) },
        init.signal,
      )
      if (init.signal?.aborted) throw init.signal.reason
      statuses.push(status)
      return new Response(JSON.stringify(body), { status })
    },
  }
}
