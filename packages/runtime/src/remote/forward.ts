import { randomUUID } from 'node:crypto'
import {
  Agent,
  createServer,
  request,
  type IncomingHttpHeaders,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http'
import { Agent as SecureAgent, request as secureRequest } from 'node:https'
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

  const answer = async (incoming: IncomingMessage, reply: ServerResponse) => {
    const url = new URL(incoming.url ?? '/', 'http://127.0.0.1')
    const [, key = '', server = ''] = url.pathname.split('/').map(decodeURIComponent)
    const route = routes.get(key)
    const link = route?.link()
    if (route === undefined || link === undefined || server === '') {
      reply.writeHead(404).end()
      return
    }
    const id = randomUUID()
    // Open from its first byte: the session's end or the link's loss ends even an upload.
    route.open.set(id, () => {
      if (!reply.writableEnded) reply.destroy()
    })
    let removeHead = () => {}
    let removeChunk = () => {}
    try {
      const body = await bodyOf(incoming)
      removeHead = link.handle(`forward-head:${id}`, (raw) => {
        const { status, headers } = raw as { status: number; headers: Headers }
        // Sent at once, as the server sent them: a quiet event stream still opens.
        reply.writeHead(status, headers).flushHeaders()
      })
      removeChunk = link.handle(`forward-chunk:${id}`, (raw) => {
        // A provider reading slowly holds the server back, as it would reading it directly.
        if (!reply.write(Buffer.from((raw as { data: string }).data, 'base64'))) {
          link.tell(`forward-pause:${id}`, {})
          reply.once('drain', () => link.tell(`forward-resume:${id}`, {}))
        }
      })
      reply.on('close', () => {
        // The provider let go before the reply ended: the app ends its request to the server.
        if (!reply.writableEnded) link.tell(`forward-abort:${id}`, {})
      })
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
      if (reply.headersSent || reply.destroyed) reply.destroy()
      else reply.writeHead(502, { 'content-type': 'text/plain' }).end((error as Error).message)
    } finally {
      removeHead()
      removeChunk()
      route.open.delete(id)
    }
  }

  const base = () =>
    (listening ??= new Promise<string>((resolve, reject) => {
      const server: Server = createServer((incoming, reply) => {
        // A path that isn't one of ours, such as one that can't be decoded, ends there.
        answer(incoming, reply).catch(() => reply.destroy())
      })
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
  // Its own agents: no idle timeout ends a quiet reply, as none ends one called directly.
  const plain = new Agent({ keepAlive: true })
  const secure = new SecureAgent({ keepAlive: true })
  const open = new Map<string, AbortController>()
  const send = (
    asked: Forwarded,
    to: string,
    signal: AbortSignal,
    flow: { pause: () => void; resume: () => void },
  ) =>
    new Promise<void>((resolve, reject) => {
      const url = new URL(to)
      // The registered address keeps its own query; the provider's, if any, is added to it.
      for (const [name, value] of new URLSearchParams(asked.search))
        url.searchParams.append(name, value)
      const options = { method: asked.method, headers: asked.headers, signal }
      const answered = (incoming: IncomingMessage) => {
        flow.pause = () => {
          incoming.pause()
        }
        flow.resume = () => {
          incoming.resume()
        }
        link.tell(`forward-head:${asked.id}`, {
          status: incoming.statusCode ?? 502,
          headers: forwardable(incoming.headers),
        })
        incoming.on('data', (chunk: Buffer) =>
          link.tell(`forward-chunk:${asked.id}`, { data: chunk.toString('base64') }),
        )
        incoming.on('error', reject)
        incoming.on('close', () =>
          incoming.complete ? resolve() : reject(new Error('The server ended its reply early.')),
        )
      }
      const outgoing =
        url.protocol === 'https:'
          ? secureRequest(url, { ...options, agent: secure }, answered)
          : request(url, { ...options, agent: plain }, answered)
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
    const flow = { pause: () => {}, resume: () => {} }
    // Each answers nothing: the link sends a handler's value back as its reply.
    const removePause = link.handle(`forward-pause:${asked.id}`, () => {
      flow.pause()
    })
    const removeResume = link.handle(`forward-resume:${asked.id}`, () => {
      flow.resume()
    })
    try {
      await send(asked, to, controller.signal, flow)
    } finally {
      removeAbort()
      removePause()
      removeResume()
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
      plain.destroy()
      secure.destroy()
    },
  }
}
