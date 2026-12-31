import { createHash } from 'node:crypto'
import fs from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { afterEach } from 'vitest'
import { silentLogger } from '../../shared/logger.js'
import { packageTestHelpers } from '../../shared/test/package-helpers.mjs'
import { startPrivateSpeech } from '../src/app.js'
import type { Engine } from '../src/engine.js'

export const token = 'fictional-tool-token-'.repeat(4)
const adminToken = 'fictional-settings-token-'.repeat(4)
const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const { cleanup, temporary, connectClient } = packageTestHelpers('fictional-private-speech-')

afterEach(async () => {
  for (const finish of cleanup.splice(0).reverse()) await finish()
})

/** Whoever keeps the engine: gives out two small made-up files, and can fail in every way. */
export async function downloadServer() {
  const files = { model: Buffer.alloc(300_000, 'model '), sound: Buffer.alloc(200_000, 'sound ') }
  const asked: Array<{ name: string; range?: string }> = []
  /** Bytes after which an answer breaks off or stands still. */
  const faults: {
    breakAfter?: number
    hangAfter?: number
    ignoreRange?: boolean
    spoil?: boolean
  } = {}
  const server = createServer((req, res) => {
    const name = path.basename(req.url!) as keyof typeof files
    const range = req.headers.range
    asked.push({ name, range })
    const whole = files[name]
    const from = range && !faults.ignoreRange ? Number(/^bytes=(\d+)-$/.exec(range)![1]) : 0
    const rest = Buffer.from(whole.subarray(from))
    if (faults.spoil) rest[rest.length - 1] ^= 1
    res.writeHead(from ? 206 : 200, {
      'content-length': rest.length,
      ...(from && { 'content-range': `bytes ${from}-${whole.length - 1}/${whole.length}` }),
    })
    const until = faults.breakAfter ?? faults.hangAfter
    if (until === undefined || until >= rest.length) return res.end(rest)
    res.write(rest.subarray(0, until), () => {
      // A little later, so that what was sent has arrived, as on a real connection.
      if (faults.breakAfter !== undefined) setTimeout(() => res.destroy(), 100)
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  cleanup.push(() => {
    server.closeAllConnections()
    return new Promise<void>((resolve) => server.close(() => resolve()))
  })
  const at = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const file = (name: keyof typeof files) => ({
    name: `${name}.gguf`,
    url: `${at}/${name}`,
    bytes: files[name].length,
    sha256: sha256(files[name]),
  })
  const engine: Engine = {
    id: 'made-up',
    options: ['--made-up'],
    files: [file('model'), file('sound')],
  }
  return { engine, asked, faults, close: () => server.closeAllConnections() }
}

/**
 * Stands in for the engine's program: it takes the same options and answers
 * with what it was given. `notes` collects one line for each start and each piece.
 */
export function standInProgram(
  folder: string,
  { script, wordless = false }: { script?: string; wordless?: boolean } = {},
) {
  const notes = path.join(folder, 'notes')
  fs.writeFileSync(notes, '')
  const windows = process.platform === 'win32'
  const file = path.join(folder, windows ? 'speech-engine.exe' : 'speech-engine')
  // Windows starts no scripts, and can wait for ever over a message about one. There a small
  // program of its own, which ends at once, stands for an engine that doesn't start.
  if (windows) fs.copyFileSync(path.join(process.env.SystemRoot!, 'System32/where.exe'), file)
  else
    fs.writeFileSync(
      file,
      script ??
        `#!${process.execPath}
const fs = require('node:fs')
const { createServer } = require('node:http')
const option = (name) => process.argv[process.argv.indexOf(name) + 1]
const note = (line) => fs.appendFileSync(${JSON.stringify(notes)}, line + '\\n')
note('start ' + process.pid + ' ' + fs.existsSync(option('-m')) + ' ' + fs.existsSync(option('--mmproj')))
let heard = 0
createServer(async (req, res) => {
  if (req.url === '/health') return res.end('{}')
  let body = ''
  for await (const part of req) body += part
  if (req.url === '/tts') {
    const { input, seed, speaker_ref_b64 } = JSON.parse(body)
    note('says ' + seed + ' ' + speaker_ref_b64.slice(0, 5) + ' ' + input)
    res.once('close', () => res.writableFinished || note('left'))
    if (input.includes('slowly')) await new Promise((resolve) => setTimeout(resolve, 2000))
    if (input.includes('impossible')) return res.writeHead(500).end()
    // Bytes 28 to 31 say how many bytes a second has.
    const sound = Buffer.alloc(44 + Buffer.byteLength(input))
    sound.writeUInt32LE(96000, 28)
    sound.write(input, 44)
    return res.end(sound)
  }
  const sound = Buffer.from(JSON.parse(body).messages[1].content[0].input_audio.data, 'base64')
  const seconds = (sound.length - 44) / 32000
  note('piece ' + seconds.toFixed(2))
  await new Promise((resolve) => setTimeout(resolve, Number(process.env.SLOW ?? 50)))
  res.end(JSON.stringify({ choices: [{ message: { content: ++heard === 2 && ${wordless} ? '<|im_end|>' : 'language En<asr_text>piece ' + heard + '<|im_end|>' } }] }))
}).listen(Number(option('--port')), '127.0.0.1')
`,
    )
  return {
    path: file,
    sha256: sha256(fs.readFileSync(file)),
    notes: () => fs.readFileSync(notes, 'utf8').split('\n').filter(Boolean),
  }
}

/** The whole plugin on made-up files, spoken to the way the app does. */
export async function plugin(
  options: Parameters<typeof startPrivateSpeech>[2] = {},
  engineIs?: Parameters<typeof standInProgram>[1],
) {
  const root = temporary()
  const program = standInProgram(root, engineIs)
  const folders = { home: path.join(root, 'home'), bin: '', scratch: '' }
  folders.bin = path.join(folders.home, 'bin')
  folders.scratch = path.join(folders.home, 'scratch')
  for (const folder of Object.values(folders)) fs.mkdirSync(folder, { recursive: true })
  const own = new URL('../', import.meta.url)
  const running = await startPrivateSpeech(
    { ...folders, port: 0, token, adminToken },
    {
      program: program.path,
      sha256: program.sha256,
      voices: fileURLToPath(new URL('voices', own)),
      rules: fileURLToPath(
        new URL('node_modules/@fluidinference/text-processing-rs/text_processing_rs_bg.wasm', own),
      ),
    },
    { logger: silentLogger, freeBytes: () => 1e12, speaks: true, ...options },
  )
  let closed: Promise<void> | undefined
  const close = () => (closed ??= running.close())
  cleanup.push(close)
  const at = `http://127.0.0.1:${(running.httpServer.address() as AddressInfo).port}`
  const headers = {
    Authorization: `Bearer ${adminToken}`,
    'Content-Type': 'application/json',
    // An idle connection of the test's own would hold up closing the plugin for 4 seconds.
    Connection: 'close',
  }
  const send = (route: string, body: unknown, signal?: AbortSignal) =>
    fetch(at + route, { method: 'POST', headers, body: JSON.stringify(body), signal })
  const view = async () => (await fetch(`${at}/v1/configuration`, { headers })).json()
  return {
    folders,
    program,
    close,
    /** An agent's side of the plugin. */
    agent: () =>
      connectClient(
        new Client({ name: 'fixture', version: '1' }),
        new StreamableHTTPClientTransport(new URL(`${at}/mcp`), {
          requestInit: { headers: { Authorization: `Bearer ${token}` } },
        }),
      ),
    view,
    act: (action: string, more: object = { part: 'speech' }) =>
      send('/v1/configuration', { configRevision: 0, payload: { action, ...more } }),
    send,
    get: (route: string, credential: string | null = adminToken) =>
      fetch(at + route, {
        headers: { ...headers, Authorization: credential ? `Bearer ${credential}` : '' },
      }),
    transcribe: (file: string, signal?: AbortSignal) => send('/v1/transcribe', { file }, signal),
    /** Waits until the engine is in the state, and gives what the page would show. */
    async until(state: string, part = 'speech') {
      for (let tries = 0; tries < 500; tries++) {
        const { [part]: now } = await view()
        if (now.state === state) return now
        await new Promise((resolve) => setTimeout(resolve, 10))
      }
      throw new Error(`never ${state}: ${JSON.stringify(await view())}`)
    },
  }
}
