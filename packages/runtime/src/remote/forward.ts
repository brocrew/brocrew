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
import { HostedCallNotMade, type HostedToolCheck, type HostedToolResult } from '../agent-tools'
import { TOOL_INTERRUPTED } from './tools'

/**
 * The tool proxy: a provider reaches the plugin tools and the person's own servers at its agent
 * host, and each request goes over the link to the app, which sends it to the server's own address
 * and passes the reply back as it came. Nothing here reads MCP: status, headers and body bytes
 * cross unchanged and in order. The one exception is a plugin tool call from a server, when a file
 * mapper is given: its arguments and its JSON or event-stream answer may be rewritten for files.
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
  /** Selected by the provider adapter through this host route. */
  readonly ownTools?: boolean
  readonly method: string
  readonly search: string
  readonly headers: Headers
  /** The request's bytes, in base64. */
  readonly body?: string
}

interface Route {
  readonly link: () => RemoteLink | undefined
  ownTools?: string
  /** Its provider's own check of each call to its own tools. */
  check?: HostedToolCheck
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
    if (route === undefined || server === '' || (link === undefined && server !== route.ownTools)) {
      reply.writeHead(404).end()
      return
    }
    const id = randomUUID()
    let asked: Messages = NO_MESSAGES
    let forwarding = id
    const gaveUp = new AbortController()
    const said = (answers: readonly unknown[]) =>
      reply
        .writeHead(200, { 'content-type': 'application/json' })
        .end(JSON.stringify(asked.batched ? answers : answers[0]))
    // Open from its first byte: the session's end or the link's loss ends even an upload.
    route.open.set(id, () => {
      gaveUp.abort()
      if (reply.writableEnded) return
      const calls = asked.all.filter(isToolCall)
      if (calls.length > 0 && !reply.headersSent)
        said(calls.map((call) => ({ jsonrpc: '2.0', id: call.id, result: INTERRUPTED })))
      else reply.destroy()
    })
    let removeHead = () => {}
    let removeChunk = () => {}
    try {
      const body = await bodyOf(incoming)
      if (server === route.ownTools) asked = messagesOf(incoming.method, body)
      if (link === undefined) {
        if (asked.all.some(isToolCall)) route.open.get(id)?.()
        else reply.writeHead(404).end()
        return
      }
      reply.on('close', () => {
        if (reply.writableEnded) return
        gaveUp.abort()
        // The provider let go before the reply ended: the app ends its request to the server.
        link.tell(`forward-abort:${forwarding}`, {})
      })
      const request = {
        id,
        server,
        ownTools: server === route.ownTools,
        method: incoming.method ?? 'GET',
        search: url.search,
        headers: forwardable(incoming.headers),
        ...(body.length > 0 && { body: body.toString('base64') }),
      } satisfies Forwarded
      const { check } = route
      if (check !== undefined && asked.all.some(isToolCall)) {
        /** Forwards one of the request's messages and collects what its endpoint replied. */
        const forwarded = async (message: Message): Promise<Replied> => {
          const sent = asked.batched ? Buffer.from(JSON.stringify(message)) : body
          forwarding = randomUUID()
          const replied = { status: 502, headers: {} as Headers, pieces: [] as Buffer[] }
          removeHead = link.handle(`forward-head:${forwarding}`, (raw) => {
            Object.assign(replied, raw as { status: number; headers: Headers })
          })
          removeChunk = link.handle(`forward-chunk:${forwarding}`, (raw) => {
            replied.pieces.push(Buffer.from((raw as { data: string }).data, 'base64'))
          })
          try {
            await link.ask(`forward:${key}`, {
              ...request,
              id: forwarding,
              headers: { ...request.headers, 'content-length': String(sent.length) },
              body: sent.toString('base64'),
            } satisfies Forwarded)
          } finally {
            removeHead()
            removeChunk()
          }
          const answered = Buffer.concat(replied.pieces)
          // Its session is not known there, as after the app started again: nothing was run.
          if (replied.status === 404)
            throw new HostedCallNotMade(replied.status, replied.headers, answered)
          return { status: replied.status, answer: answerIn(answered, message.id) }
        }
        const answers: unknown[] = []
        for (const message of asked.all) {
          if (!isToolCall(message)) {
            const { answer } = await forwarded(message)
            if (answer !== undefined) answers.push(answer)
            continue
          }
          // Its provider's check decides before the call crosses, and is told what it answered.
          const result = await check(
            {
              name: message.params.name,
              arguments: message.params.arguments ?? {},
              meta: message.params._meta,
              signal: gaveUp.signal,
            },
            async () => {
              try {
                return toolResultOf(await forwarded(message))
              } catch (error) {
                // The link was lost, or the session ended: the call says so, as it does unchecked.
                if (gaveUp.signal.aborted) return INTERRUPTED
                throw error
              }
            },
          )
          answers.push({ jsonrpc: '2.0', id: message.id, result })
        }
        if (!reply.writableEnded) said(answers)
        return
      }
      removeHead = link.handle(`forward-head:${id}`, (raw) => {
        if (reply.writableEnded) return
        const { status, headers } = raw as { status: number; headers: Headers }
        // Sent at once, as the server sent them: a quiet event stream still opens.
        reply.writeHead(status, headers).flushHeaders()
      })
      let paused = false
      removeChunk = link.handle(`forward-chunk:${id}`, (raw) => {
        if (reply.writableEnded) return
        // A provider reading slowly holds the server back, as it would reading it directly. The
        // pieces already on their way arrive meanwhile; one pause covers them all.
        if (!reply.write(Buffer.from((raw as { data: string }).data, 'base64')) && !paused) {
          paused = true
          link.tell(`forward-pause:${id}`, {})
          reply.once('drain', () => {
            paused = false
            link.tell(`forward-resume:${id}`, {})
          })
        }
      })
      await link.ask(`forward:${key}`, request)
      reply.end()
    } catch (error) {
      if (reply.writableEnded) return
      if (error instanceof HostedCallNotMade && !reply.headersSent) {
        reply.writeHead(error.status, error.headers).end(error.body)
        return
      }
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
    serve(
      key: string,
      link: () => RemoteLink | undefined,
      ownTools?: string,
      check?: HostedToolCheck,
    ) {
      const address = at
      if (address === undefined) throw new Error('The tool proxy is not listening yet.')
      const route = routes.get(key)
      if (route === undefined) routes.set(key, { link, ownTools, check, open: new Map() })
      else if (ownTools !== undefined) Object.assign(route, { ownTools, check })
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
  /** The plugin it is a route of; absent for one of the person's own servers. */
  readonly pluginId?: string
  /**
   * The capability its requests carry from here: the route's own, for a session on another
   * machine, whose provider may hold an older one. Absent: the provider's own passes through.
   */
  readonly bearer?: string
}

/** What a plugin's tool answers, as far as its files go. */
export interface PluginCallResult {
  readonly content?: readonly unknown[]
  readonly structuredContent?: unknown
  readonly isError?: boolean
}

/**
 * The files of a plugin call from an agent on another machine. A file it names there is brought
 * here for the length of the call, and a file the plugin saved here is copied there. A copy that
 * fails is the call's answer, in its own words.
 */
export interface PluginCallFiles {
  given(
    plugin: string,
    tool: string,
    args: Readonly<Record<string, unknown>>,
    /** Ends with the call: a copy still running then is stopped. */
    signal: AbortSignal,
  ): Promise<{ readonly args: Readonly<Record<string, unknown>>; release(): void }>
  returned(
    plugin: string,
    tool: string,
    result: PluginCallResult,
    signal: AbortSignal,
  ): Promise<PluginCallResult>
}

interface ToolCall {
  readonly id?: unknown
  readonly method?: unknown
  readonly params: {
    readonly name: string
    readonly arguments?: Record<string, unknown>
    readonly _meta?: unknown
  }
}

const INTERRUPTED: HostedToolResult = {
  content: [{ type: 'text', text: TOOL_INTERRUPTED.message }],
}

/** One JSON-RPC message of a request. */
interface Message {
  readonly id?: unknown
  readonly method?: unknown
  readonly params?: { readonly name?: unknown }
}

/** The messages a request carries: one, or several sent as a batch. */
interface Messages {
  readonly all: readonly Message[]
  readonly batched: boolean
}

const NO_MESSAGES: Messages = { all: [], batched: false }

function messagesOf(method: string | undefined, body: Buffer): Messages {
  if (method !== 'POST' || body.length === 0) return NO_MESSAGES
  try {
    const sent: unknown = JSON.parse(body.toString('utf8'))
    const all = (Array.isArray(sent) ? sent : [sent]).filter(
      (one): one is Message => typeof one === 'object' && one !== null,
    )
    return { all, batched: Array.isArray(sent) }
  } catch {
    return NO_MESSAGES
  }
}

const isToolCall = (message: Message): message is ToolCall =>
  message.method === 'tools/call' && typeof message.params?.name === 'string'

/** What an endpoint replied to one message: its status, and its answer to that message if any. */
interface Replied {
  readonly status: number
  readonly answer?: { readonly result?: unknown; readonly error?: { readonly message?: unknown } }
}

/** The answer to the message of this id in a JSON or event-stream reply. */
function answerIn(replied: Buffer, id: unknown): Replied['answer'] {
  const text = replied.toString('utf8')
  const messages = text.trimStart().startsWith('{')
    ? [text]
    : text
        .split(/\r?\n/)
        .filter((line) => line.startsWith('data:'))
        .map((line) => line.slice(5))
  for (const one of messages) {
    try {
      const message = JSON.parse(one) as (Replied['answer'] & { id?: unknown }) | null
      if (message?.id === id && id !== undefined) return message ?? undefined
    } catch {
      // Not a message of its own.
    }
  }
  return undefined
}

/**
 * The result of a call that reached its endpoint. An endpoint that refused the call says so as a
 * failed call. One that gave no answer leaves it unknown whether the tool ran: that is an error.
 */
function toolResultOf({ status, answer }: Replied): HostedToolResult {
  if (typeof answer?.result === 'object' && answer.result !== null)
    return answer.result as HostedToolResult
  if (answer?.error !== undefined)
    return { content: [{ type: 'text', text: String(answer.error.message) }], isError: true }
  throw new Error(`its endpoint answered ${String(status)} without a result`)
}

/** The request as a plugin tool call, if it is one. */
function toolCallOf(asked: Pick<Forwarded, 'method' | 'body'>): ToolCall | undefined {
  if (asked.method !== 'POST' || asked.body === undefined) return undefined
  try {
    const message = JSON.parse(Buffer.from(asked.body, 'base64').toString('utf8')) as {
      method?: unknown
      params?: { name?: unknown }
    } | null
    return message?.method === 'tools/call' && typeof message.params?.name === 'string'
      ? (message as ToolCall)
      : undefined
  } catch {
    return undefined
  }
}

/** A tool's answer that says why its files could not be copied, as a tool says a failure. */
const saidAsTheAnswer = (id: unknown, error: unknown) =>
  Buffer.from(
    JSON.stringify({
      jsonrpc: '2.0',
      id,
      result: { content: [{ type: 'text', text: (error as Error).message }], isError: true },
    }),
  )

/** The line endings an event stream may use. */
const LINE_END = /\r\n|\n|\r/

/** One event of an event stream, with its data line replaced; its other lines and line ending stay. */
function withData(event: string, data: string): string {
  const others = event.split(LINE_END).filter((line) => !line.startsWith('data:'))
  return [...others, `data: ${data}`].join(LINE_END.exec(event)?.[0] ?? '\n')
}

/**
 * The app's end for one session: a forwarded request goes to the server's own address. With
 * `files`, for a session on another machine, a plugin's tool call is read for the files it names;
 * everything else crosses unopened.
 */
export function offerForwarding(
  link: RemoteLink,
  key: string,
  servers: (
    server: string,
    ownTools: boolean,
  ) => readonly ForwardedServer[] | Promise<readonly ForwardedServer[]>,
  files?: PluginCallFiles,
): { dispose(): void } {
  // Its own agents: no idle timeout ends a quiet reply, as none ends one called directly.
  const plain = new Agent({ keepAlive: true })
  const secure = new SecureAgent({ keepAlive: true })
  const open = new Map<string, AbortController>()
  const send = (
    asked: Forwarded,
    to: ForwardedServer,
    signal: AbortSignal,
    flow: { pause: () => void; resume: () => void },
    /** A plugin tool call whose result is read for the files it names. */
    read?: { plugin: string; tool: string },
  ) =>
    new Promise<void>((resolve, reject) => {
      const url = new URL(to.url)
      // The registered address keeps its own query; the provider's, if any, is added to it.
      for (const [name, value] of new URLSearchParams(asked.search))
        url.searchParams.append(name, value)
      const headers =
        to.bearer === undefined
          ? asked.headers
          : { ...asked.headers, authorization: `Bearer ${to.bearer}` }
      const options = { method: asked.method, headers, signal }
      const head = (incoming: IncomingMessage, given = forwardable(incoming.headers)) =>
        link.tell(`forward-head:${asked.id}`, {
          status: incoming.statusCode ?? 502,
          headers: given,
        })
      const chunk = (data: Buffer) =>
        link.tell(`forward-chunk:${asked.id}`, { data: data.toString('base64') })
      const passed = (incoming: IncomingMessage) => {
        flow.pause = () => {
          incoming.pause()
        }
        flow.resume = () => {
          incoming.resume()
        }
        head(incoming)
        incoming.on('data', chunk)
        incoming.on('error', reject)
        incoming.on('close', () =>
          incoming.complete ? resolve() : reject(new Error('The server ended its reply early.')),
        )
      }
      /** The result with its files copied; a copy that fails is the answer. */
      const copied = async (message: { id?: unknown; result?: unknown }) => {
        if (typeof message.result !== 'object' || message.result === null) return undefined
        try {
          const result = await files!.returned(read!.plugin, read!.tool, message.result, signal)
          return result === message.result
            ? undefined
            : Buffer.from(JSON.stringify({ ...message, result }))
        } catch (error) {
          return saidAsTheAnswer(message.id, error)
        }
      }
      const readThrough = async (incoming: IncomingMessage) => {
        const type = String(incoming.headers['content-type'] ?? '')
        // A provider reading slowly holds the next piece back here.
        let resumed: Promise<void> | undefined
        let resume = () => {}
        flow.pause = () => {
          resumed ??= new Promise<void>((go) => {
            resume = () => {
              resumed = undefined
              go()
            }
          })
        }
        flow.resume = () => resume()
        // A call that has ended holds nothing back: the reading below ends with it.
        signal.addEventListener('abort', () => resume(), { once: true })
        if (type.startsWith('application/json')) {
          const whole = await bodyOf(incoming)
          let body = whole
          try {
            body = (await copied(JSON.parse(whole.toString('utf8')))) ?? whole
          } catch {
            // Not a message this end can read: it crosses as it came.
          }
          head(incoming, {
            ...forwardable(incoming.headers),
            'content-length': String(body.length),
          })
          chunk(body)
          return
        }
        // An event may be rewritten, so the stream's length is no longer the server's.
        const headers = forwardable(incoming.headers)
        delete headers['content-length']
        head(incoming, headers)
        const decoder = new TextDecoder()
        let pending = ''
        for await (const piece of incoming) {
          pending += decoder.decode(piece as Buffer, { stream: true })
          for (;;) {
            const gap = /\r\n\r\n|\n\n|\r\r/.exec(pending)
            if (gap === null) break
            const event = pending.slice(0, gap.index)
            pending = pending.slice(gap.index + gap[0].length)
            let sent = event
            try {
              const data = event
                .split(LINE_END)
                .filter((line) => line.startsWith('data:'))
                .map((line) => line.slice(line.startsWith('data: ') ? 6 : 5))
                .join('\n')
              const body = data === '' ? undefined : await copied(JSON.parse(data))
              if (body !== undefined) sent = withData(event, body.toString('utf8'))
            } catch {
              // An event this end can't read crosses as it came.
            }
            await resumed
            chunk(Buffer.from(sent + gap[0]))
          }
        }
        pending += decoder.decode()
        if (pending !== '') chunk(Buffer.from(pending))
      }
      const answered = (incoming: IncomingMessage) => {
        const type = String(incoming.headers['content-type'] ?? '')
        if (
          read === undefined ||
          incoming.headers['content-encoding'] !== undefined ||
          !(type.startsWith('application/json') || type.startsWith('text/event-stream'))
        ) {
          passed(incoming)
          return
        }
        readThrough(incoming).then(
          () =>
            incoming.complete ? resolve() : reject(new Error('The server ended its reply early.')),
          reject,
        )
      }
      const outgoing =
        url.protocol === 'https:'
          ? secureRequest(url, { ...options, agent: secure }, answered)
          : request(url, { ...options, agent: plain }, answered)
      outgoing.on('error', reject)
      outgoing.end(asked.body === undefined ? undefined : Buffer.from(asked.body, 'base64'))
    })
  /** A plugin's tool call from another machine: its files are carried around the call. */
  const carried = async (
    asked: Forwarded,
    call: ToolCall,
    to: ForwardedServer & { pluginId: string },
    signal: AbortSignal,
    flow: { pause: () => void; resume: () => void },
  ) => {
    const tool = call.params.name
    const named = call.params.arguments ?? {}
    let given: Awaited<ReturnType<PluginCallFiles['given']>>
    try {
      given = await files!.given(to.pluginId, tool, named, signal)
    } catch (error) {
      // A call that ended while its files were being brought has nobody to answer.
      if (signal.aborted) throw error
      // The call never reached the plugin; the agent reads why, as it reads a tool's failure.
      const body = saidAsTheAnswer(call.id, error)
      link.tell(`forward-head:${asked.id}`, {
        status: 200,
        headers: { 'content-type': 'application/json', 'content-length': String(body.length) },
      })
      link.tell(`forward-chunk:${asked.id}`, { data: body.toString('base64') })
      return
    }
    /** The request with the arguments as the plugin gets them. */
    const withArguments = (args: Readonly<Record<string, unknown>>): Forwarded => {
      const body = Buffer.from(
        JSON.stringify({ ...call, params: { ...call.params, arguments: args } }),
      )
      return {
        ...asked,
        body: body.toString('base64'),
        headers: { ...asked.headers, 'content-length': String(body.length) },
      }
    }
    try {
      await send(given.args === named ? asked : withArguments(given.args), to, signal, flow, {
        plugin: to.pluginId,
        tool,
      })
    } finally {
      given.release()
    }
  }
  const removeForward = link.handle(`forward:${key}`, async (raw) => {
    const asked = raw as Forwarded
    // Owned from here: a request let go while its routes are still being read goes nowhere.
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
      const to = (await servers(asked.server, asked.ownTools === true)).find(
        (one) => one.name === asked.server,
      )
      if (to === undefined)
        throw new Error(`This conversation has no server called ${asked.server}.`)
      controller.signal.throwIfAborted()
      const call = files !== undefined && to.pluginId !== undefined ? toolCallOf(asked) : undefined
      if (call === undefined) await send(asked, to, controller.signal, flow)
      else
        await carried(
          asked,
          call,
          to as ForwardedServer & { pluginId: string },
          controller.signal,
          flow,
        )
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
