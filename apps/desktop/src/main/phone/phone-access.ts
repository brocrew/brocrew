import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer, ServerResponse, type IncomingMessage } from 'node:http'
import type { AddressInfo } from 'node:net'
import { PassThrough, type Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib'
import express, { type Request, type Response } from 'express'
import QRCode from 'qrcode'
import { WebSocket, WebSocketServer } from 'ws'
import type { DroppedPathVerdict } from '../../shared/runtime-ipc'
import type { LocalZone } from '../../shared/local-time'
import {
  PHONE_LINK_HEADER,
  PHONE_PRESS_HEADER,
  type PhoneAnswer,
  type PhoneNotice,
  type PhonePressLost,
} from '../../shared/phone-commands'
import { THEME_SCHEME } from '../../shared/themes/css'
import { themeAssetResponse } from '../themes/asset-protocol'
import type { ThemeStore } from '../themes/store'
import type { PhoneFile } from '../../shared/phone-files'
import { sendGivenFile, type GivenFile } from './given-file'
import type { PhonePicture } from './sent-picture'
import { phoneSession } from './phone-session'

export interface PhoneAccess {
  readonly scanUrl: string
  readonly qr: string
  publish(notice: PhoneNotice): void
  /** Ends every phone link and refuses new ones until wake(), keeping the pairing. */
  endLinks(): void
  wake(): void
  stop(): Promise<void>
}

export function isPhoneEventUpgrade(
  request: Pick<IncomingMessage, 'url' | 'headers'>,
  origin: string,
): boolean {
  return request.url === '/events' && request.headers.origin === origin
}

export async function servePhone(options: {
  host: string
  assets: string
  themes: Pick<ThemeStore, 'refresh' | 'reading' | 'asset'>
  /** The window's own command dispatcher, which checks each command as it does the window's. */
  command: (input: unknown) => Promise<unknown>
  localZone: () => LocalZone | null
  handFile?: (
    file: { name: string; bytes: AsyncIterable<Uint8Array> },
    cwd: string,
  ) => Promise<DroppedPathVerdict[]>
  /** The picture handed over with a message: by its turn, the message there and its place in that. */
  sentPicture?: (
    sessionId: string,
    ordinal: number,
    part: number,
    at: number,
  ) => Promise<PhonePicture | null>
  /** The file a message names or a card carries. */
  givenFile?: (file: PhoneFile) => Promise<GivenFile | string>
  port?: number
  beat?: number
}): Promise<PhoneAccess> {
  const beat = options.beat ?? 4_000
  const app = express()
  const server = createServer(app)
  const sockets = new WebSocketServer({ noServer: true })
  const access = phoneSession()
  let origin = ''
  let stopped = false
  let closing: Promise<void> | undefined
  let asleep = false
  const links = new Map<string, WebSocket>()
  const answered = new WeakSet<WebSocket>()
  // What became of each press a person made, kept until Stop: a phone may ask hours later.
  const presses = new Map<string, Promise<PhoneAnswer>>()
  // ws's heartbeat: a link that did not answer the last ping is ended. Pages cannot see pings,
  // so each tick also sends the phone a beat.
  const heartbeat = setInterval(() => {
    for (const client of sockets.clients) {
      if (!answered.delete(client)) {
        client.terminate()
        continue
      }
      client.ping()
      client.send(JSON.stringify({ kind: 'beat' } satisfies PhoneNotice))
    }
  }, beat)

  function terminateLinks(): void {
    for (const client of sockets.clients) client.terminate()
  }

  function stop(): Promise<void> {
    stopped = true
    clearInterval(heartbeat)
    closing ??= new Promise<void>((resolve, reject) => {
      terminateLinks()
      sockets.close()
      server.close((error) => (error ? reject(error) : resolve()))
      server.closeAllConnections()
    })
    return closing
  }

  function onOpenLink(request: Request, response: Response, id: string | undefined): boolean {
    if (!access.paired(request)) {
      response.sendStatus(401)
      return false
    }
    if (links.get(id ?? '')?.readyState !== WebSocket.OPEN) {
      response.sendStatus(410)
      return false
    }
    return true
  }

  async function run(input: { kind?: unknown } | undefined): Promise<PhoneAnswer> {
    try {
      if (input?.kind === 'theme') {
        await options.themes.refresh()
        return { value: options.themes.reading() }
      }
      return { value: await options.command(input) }
    } catch (error) {
      return { error: error instanceof Error ? error.message : 'Request failed.' }
    }
  }

  app.get('/theme/*asset', access.read, async (request, response) => {
    response.set('Cache-Control', 'no-store')
    if (!onOpenLink(request, response, request.query.link as string | undefined)) return
    const url = new URL(request.originalUrl, origin)
    url.searchParams.delete('link')
    const asset = await themeAssetResponse(
      `${THEME_SCHEME}://${url.pathname.slice('/theme/'.length)}${url.search}`,
      options.themes,
    )
    if (!asset) return void response.sendStatus(404)
    response.set({
      'Content-Type': asset.contentType,
      'Content-Length': String(asset.bytes.length),
    })
    response.send(asset.bytes)
  })

  app.get('/sent/:conversation/:ordinal/:part/:at', access.read, async (request, response) => {
    if (!onOpenLink(request, response, request.query.link as string | undefined)) return
    const { conversation, ...place } = request.params
    const [ordinal, part, at] = [place.ordinal, place.part, place.at].map(Number)
    const picture = await options.sentPicture?.(conversation as string, ordinal!, part!, at!)
    if (!picture) return void response.sendStatus(404)
    response.set({
      'Content-Type': picture.contentType,
      // Asked for again each time it is drawn, so one that has gone since is said by its name.
      'Cache-Control': 'private, no-cache',
    })
    // A phone that leaves meanwhile, or a file that goes, ends this answer only.
    await pipeline(picture.body, response).catch(() => {})
  })

  // Asks for the pairing only: the phone may end its link while the file is in front of it.
  app.get('/file', access.read, async (request, response) => {
    if (!access.paired(request)) return void response.sendStatus(401)
    const { kept, conversation = '', path } = request.query as Record<string, string>
    const file = kept ? { kept } : { conversation, path: path ?? '' }
    const given = await options.givenFile?.(file)
    await sendGivenFile(given, options.assets, response).finally(() => {
      if (typeof given === 'object') given.release?.()
    })
  })

  app.set('env', 'production')
  // No size cap of its own: a long message goes as it would from the window.
  app.use('/api', access.read, express.json({ limit: Infinity }))
  app.post('/api/pair', async (request, response) => {
    response.sendStatus((await access.accept(request, request.body?.scan)) ? 204 : 403)
  })
  app.post('/api/command', async (request, response) => {
    if (!onOpenLink(request, response, request.get(PHONE_LINK_HEADER))) return
    const press = request.get(PHONE_PRESS_HEADER)
    const running = (press === undefined ? undefined : presses.get(press)) ?? run(request.body)
    if (press !== undefined) presses.set(press, running)
    const answer = await running
    response.status('error' in answer ? 409 : 200).json(answer)
  })
  // The link the press was made on is over once the phone asks on another. Ending it here, before
  // answering, means a late press cannot run after the phone has said it was not sent.
  app.post('/api/press', async (request, response) => {
    if (!onOpenLink(request, response, request.get(PHONE_LINK_HEADER))) return
    const press = request.get(PHONE_PRESS_HEADER)
    if (press === undefined) return void response.sendStatus(400)
    const madeOn = press.slice(0, press.lastIndexOf('/'))
    links.get(madeOn)?.terminate()
    links.delete(madeOn)
    response.json((await presses.get(press)) ?? ({ lost: true } satisfies PhonePressLost))
  })
  app.post('/api/attachment', async (request, response) => {
    if (!access.paired(request)) return void response.sendStatus(401)
    const isFile = request.is('application/octet-stream')
    const encoding = request.get('Content-Encoding')?.toLowerCase() || 'identity'
    const decode = uploadDecoders.get(encoding)
    if (isFile && encoding !== 'identity' && decode === undefined)
      return void response.sendStatus(415)
    const { name, cwd } = request.query
    if (!options.handFile || typeof name !== 'string' || !isFile)
      return void response.sendStatus(400)
    let readFailed = false
    async function* bytes(): AsyncIterable<Uint8Array> {
      const source = request.iterator({ destroyOnReturn: false })
      try {
        yield* decode === undefined ? source : decodeUpload(source, decode())
      } catch (error) {
        readFailed = true
        throw error
      }
    }
    const verdicts = await options.handFile(
      { name, bytes: bytes() },
      typeof cwd === 'string' ? cwd : '',
    )
    if (!request.readableEnded && !request.destroyed) request.resume()
    if (readFailed) return void response.sendStatus(400)
    response.json(verdicts)
  })
  app.get('/', (_request, response) => response.sendFile('phone.html', { root: options.assets }))
  app.use(express.static(options.assets))

  server.on('upgrade', (request, socket, head) => {
    socket.on('error', () => socket.destroy())
    if (!isPhoneEventUpgrade(request, origin)) {
      socket.destroy()
      return
    }
    // Same session parser as the HTTP endpoints, following ws's Express session example.
    const incoming = request as Request
    access.read(incoming, new ServerResponse(request) as Response, (error?: unknown) => {
      if (asleep) return void socket.destroy()
      if (error || stopped || !access.paired(incoming)) {
        socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n')
        return
      }
      sockets.handleUpgrade(request, socket, head, (client) => {
        const id = randomUUID()
        links.set(id, client)
        answered.add(client)
        client.on('pong', () => answered.add(client))
        client.on('close', () => links.delete(id))
        client.on('error', () => client.terminate())
        client.send(
          JSON.stringify({
            kind: 'link',
            id,
            beat,
            zone: options.localZone(),
          } satisfies PhoneNotice),
        )
      })
    })
  })

  try {
    const listening = once(server, 'listening')
    server.listen(options.port ?? 0, options.host)
    await listening
    origin = `http://${options.host}:${(server.address() as AddressInfo).port}`
    const scanUrl = `${origin}/#${access.scan}`
    const qr = await QRCode.toDataURL(scanUrl)
    return {
      scanUrl,
      qr,
      publish(message) {
        const notice = JSON.stringify(message)
        for (const client of sockets.clients)
          if (client.readyState === WebSocket.OPEN) client.send(notice)
      },
      endLinks() {
        asleep = true
        terminateLinks()
      },
      wake() {
        asleep = false
      },
      stop,
    }
  } catch (error) {
    // A server whose bind failed is already closed. Keep the startup error.
    await stop().catch(() => {})
    throw error
  }
}

const uploadDecoders = new Map<string, () => Transform>([
  ['br', createBrotliDecompress],
  ['deflate', createInflate],
  ['gzip', createGunzip],
])

async function* decodeUpload(
  source: AsyncIterable<Uint8Array>,
  decoder: Transform,
): AsyncIterable<Uint8Array> {
  const output = new PassThrough()
  const decoding = pipeline(source, decoder, output)
  // The iterator sees the same stream failure, even if it is waiting on a disk write.
  void decoding.catch(() => {})
  try {
    yield* output
    await decoding
  } finally {
    output.destroy()
    await decoding.catch(() => {})
  }
}
