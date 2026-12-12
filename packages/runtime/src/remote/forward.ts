import { randomUUID } from 'node:crypto'
import {
  Agent,
  createServer,
  request,
  type IncomingHttpHeaders,
  type IncomingMessage,
  type Server,
} from 'node:http'
import type { AddressInfo } from 'node:net'
import type { RemoteLink } from '@brobot2/shared/remote-link'

/**
 * The tool proxy: a provider reaches the plugin tools and the person's own servers at its agent
 * host, and each request goes over the link to the app, which sends it to the server's own address
 * and passes the reply back as it came. Nothing here reads MCP: status, headers and body bytes
 * cross unchanged and in order.
 */

/** Headers that belong to one connection, so each side sets its own. */
const ONE_CONNECTION = new Set([
  'connection',
  'keep-alive',
  'transfer-encoding',
  'upgrade',
  'te',
  'trailer',
  'proxy-authenticate',
  'proxy-authorization',
  'host',
])

type Headers = Record<string, string | string[]>

function forwardable(headers: IncomingHttpHeaders): Headers {
  const kept: Headers = {}
  for (const [name, value] of Object.entries(headers)) {
    if (value !== undefined && !ONE_CONNECTION.has(name)) kept[name] = value
  }
  return kept
}

async function bodyOf(message: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = []
  for await (const chunk of message) chunks.push(chunk as Buffer)
  return Buffer.concat(chunks)
}

/** One request the host forwards. */
interface Forwarded {
  readonly id: string
  readonly server: string
  readonly method: string
  readonly search: string
  readonly headers: Headers
  /** The request's bytes, in base64. */
  readonly body?: string
}

interface Route {
  readonly link: () => RemoteLink | undefined
  /** Ends each request still open on this route. */
  readonly open: Map<string, () => void>
}

/** The host's end: one loopback address on this machine for every session it runs. */
export function toolProxy() {
  const routes = new Map<string, Route>()
  let listening: Promise<string> | undefined
  let at: string | undefined

  const answer = async (incoming: IncomingMessage, reply: import('node:http').ServerResponse) => {
    const url = new URL(incoming.url ?? '/', 'http://127.0.0.1')
    const [, key = '', server = ''] = url.pathname.split('/').map(decodeURIComponent)
    const route = routes.get(key)
    const link = route?.link()
    if (route === undefined || link === undefined || server === '') {
      reply.writeHead(404).end()
      return
    }
    const body = await bodyOf(incoming)
    const id = randomUUID()
    const removeHead = link.handle(`forward-head:${id}`, (raw) => {
      const { status, headers } = raw as { status: number; headers: Headers }
      reply.writeHead(status, headers)
    })
    const removeChunk = link.handle(`forward-chunk:${id}`, (raw) => {
      reply.write(Buffer.from((raw as { data: string }).data, 'base64'))
    })
    const stop = () => {
      if (!reply.writableEnded) reply.destroy()
    }
    route.open.set(id, stop)
    reply.on('close', () => {
      // The provider let go before the reply ended: the app ends its request to the server.
      if (!reply.writableEnded) link.tell(`forward-abort:${id}`, {})
    })
    try {
      await link.ask(`forward:${key}`, {
        id,
        server,
        method: incoming.method ?? 'GET',
        search: url.search,
        headers: forwardable(incoming.headers),
        ...(body.length > 0 && { body: body.toString('base64') }),
      } satisfies Forwarded)
      reply.end()
    } catch (error) {
      if (reply.headersSent) reply.destroy()
      else reply.writeHead(502, { 'content-type': 'text/plain' }).end((error as Error).message)
    } finally {
      removeHead()
      removeChunk()
      route.open.delete(id)
    }
  }

  const base = () =>
    (listening ??= new Promise<string>((resolve, reject) => {
      const server: Server = createServer((incoming, reply) => void answer(incoming, reply))
      server.once('error', reject)
      server.listen(0, '127.0.0.1', () => {
        // The host's life is the app's; an idle proxy keeps nothing running.
        server.unref()
        at = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
        resolve(at)
      })
    }))

  const end = (route: Route | undefined) => {
    for (const stop of [...(route?.open.values() ?? [])]) stop()
  }

  return {
    /** Starts listening, once. */
    async ready(): Promise<void> {
      await base()
    },
    listening: () => at !== undefined,
    /**
     * Serves a session once listening: the address of each of its servers, reached over its
     * current link. Synchronous, so a call that gives new routes keeps its place among the calls.
     */
    serve(key: string, link: () => RemoteLink | undefined) {
      const address = at
      if (address === undefined) throw new Error('The tool proxy is not listening yet.')
      if (!routes.has(key)) routes.set(key, { link, open: new Map() })
      return (server: string) =>
        `${address}/${encodeURIComponent(key)}/${encodeURIComponent(server)}`
    },
    /** The session has ended: its open requests end with it. */
    forget(key: string) {
      end(routes.get(key))
      routes.delete(key)
    },
    /** A link was lost: the requests it was carrying end. */
    lose(link: RemoteLink) {
      for (const route of routes.values()) if (route.link() === link) end(route)
    },
  }
}

/** A server the app's end sends a forwarded request to, by its registered name and address. */
export interface ForwardedServer {
  readonly name: string
  readonly url: string
}

/** The app's end for one session: a forwarded request goes to the server's own address. */
export function offerForwarding(
  link: RemoteLink,
  key: string,
  servers: () => readonly ForwardedServer[],
): { dispose(): void } {
  // Its own agent: no idle timeout ends a quiet reply, as none ends one called directly.
  const agent = new Agent({ keepAlive: true })
  const open = new Map<string, AbortController>()
  const send = (asked: Forwarded, to: string, signal: AbortSignal) =>
    new Promise<void>((resolve, reject) => {
      const url = new URL(to)
      url.search = asked.search
      const outgoing = request(
        url,
        { method: asked.method, headers: asked.headers, agent, signal },
        (incoming) => {
          link.tell(`forward-head:${asked.id}`, {
            status: incoming.statusCode ?? 502,
            headers: forwardable(incoming.headers),
          })
          incoming.on('data', (chunk: Buffer) =>
            link.tell(`forward-chunk:${asked.id}`, { data: chunk.toString('base64') }),
          )
          incoming.on('close', () =>
            incoming.complete ? resolve() : reject(new Error('The server ended its reply early.')),
          )
        },
      )
      outgoing.on('error', reject)
      outgoing.end(asked.body === undefined ? undefined : Buffer.from(asked.body, 'base64'))
    })
  const removeForward = link.handle(`forward:${key}`, async (raw) => {
    const asked = raw as Forwarded
    const to = servers().find((one) => one.name === asked.server)?.url
    if (to === undefined) throw new Error(`This conversation has no server called ${asked.server}.`)
    const controller = new AbortController()
    open.set(asked.id, controller)
    const removeAbort = link.handle(`forward-abort:${asked.id}`, () => controller.abort())
    try {
      await send(asked, to, controller.signal)
    } finally {
      removeAbort()
      open.delete(asked.id)
    }
  })
  const abortAll = () => {
    for (const controller of [...open.values()]) controller.abort()
  }
  const removeClose = link.onClose(abortAll)
  return {
    dispose() {
      removeForward()
      removeClose()
      abortAll()
      agent.destroy()
    },
  }
}
