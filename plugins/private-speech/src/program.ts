import { spawn, type ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { createServer, type AddressInfo } from 'node:net'
import { setTimeout as pause } from 'node:timers/promises'
import { installProgram, programEnvironment } from '../../shared/installed-program.js'
import type { Logger } from '../../shared/logger.js'

/** The engine's program could not do its work. */
export class EngineFailed extends Error {}
/** It did not even start, for example because there is too little memory. */
export class NotStarted extends EngineFailed {}

/** On a Mac the program may be reached from this computer only, and reaches nothing itself. */
const CLOSED_OFF =
  '(version 1)(allow default)(deny network*)' +
  '(allow network-bind (local ip "localhost:*"))(allow network-inbound (local ip "localhost:*"))'
/** The first start after a download or a restart reads the whole engine from the disk. */
const START_MS = 180_000
const IDLE_MS = 5 * 60_000

async function freePort(): Promise<number> {
  const probe = createServer().listen(0, '127.0.0.1')
  await once(probe, 'listening')
  const { port } = probe.address() as AddressInfo
  probe.close()
  await once(probe, 'close')
  return port
}

/**
 * The program that runs an engine, in a process of its own. It starts with the first request, stays
 * for a while after the last, and ends by itself when this plugin does.
 */
export function engineProgram(
  {
    program,
    sha256,
    home,
    bin,
    scratch,
  }: { program: string; sha256: string; home: string; bin: string; scratch: string },
  files: () => { model: string; sound: string } | undefined,
  logger: Logger,
  { idleMs = IDLE_MS, startMs = START_MS } = {},
) {
  interface Running {
    child: ChildProcess
    exited: Promise<unknown>
    address: string
    key: string
  }
  let running: Promise<Running> | undefined
  let idle: NodeJS.Timeout | undefined
  let asking = 0

  async function start(): Promise<Running> {
    const engine = files()
    if (!engine) throw new EngineFailed('not downloaded')
    const [target, port] = await Promise.all([
      installProgram('speech-engine', program, sha256, bin),
      freePort(),
    ])
    const key = randomBytes(32).toString('hex')
    const args = ['-m', engine.model, '--mmproj', engine.sound, '--jinja', '-c', '8192', '-np', '1']
    // With its marks, so that what it says about the text can be told from the text.
    args.push(
      '--special',
      '--offline',
      '--log-disable',
      '--host',
      '127.0.0.1',
      '--port',
      String(port),
    )
    const closed = process.platform === 'darwin'
    const child = spawn(
      closed ? '/usr/bin/sandbox-exec' : target,
      closed ? ['-p', CLOSED_OFF, target, ...args] : args,
      {
        cwd: scratch,
        // The key keeps other programs on this computer out. The end of its input tells the program
        // that this plugin is gone, however that happened.
        env: {
          ...programEnvironment(home, scratch),
          LLAMA_API_KEY: key,
          BROCREW_END_WITH_INPUT: '1',
        },
        stdio: ['pipe', 'ignore', 'ignore'],
        windowsHide: true,
      },
    )
    child.stdin!.on('error', () => undefined)
    let gone = false
    const exited = new Promise((resolve) => {
      child.once('error', resolve)
      child.once('exit', resolve)
    }).then(() => {
      gone = true
      running = undefined
    })
    const address = `http://127.0.0.1:${port}`
    const until = Date.now() + startMs
    while (!gone && Date.now() < until) {
      const ready = await fetch(`${address}/health`, { signal: AbortSignal.timeout(2000) }).then(
        ({ ok }) => ok,
        () => false,
      )
      if (ready) return { child, exited, address, key }
      await pause(100)
    }
    logger.warn('engine did not start', { gone })
    child.kill('SIGKILL')
    await exited
    throw new NotStarted('did not start')
  }

  const started = () =>
    (running ??= start().catch((error) => {
      running = undefined
      throw error
    }))
  const rest = () => {
    clearTimeout(idle)
    if (asking === 0) idle = setTimeout(() => void stop(), idleMs).unref()
  }

  async function stop() {
    clearTimeout(idle)
    const current = await running?.catch(() => undefined)
    if (!current) return
    current.child.kill('SIGKILL')
    await current.exited
  }

  return {
    stop,
    /**
     * Starts it once ahead of need. The very first start on a computer takes about 17 seconds, later
     * ones one, and nobody should wait for that with a recording in hand.
     */
    prepare: () => void started().then(rest, () => undefined),
    /** Sends one request to the engine and gives back its answer. */
    async ask(path: string, body: unknown, signal: AbortSignal): Promise<unknown> {
      clearTimeout(idle)
      asking++
      try {
        const { address, key } = await started()
        signal.throwIfAborted()
        const response = await fetch(address + path, {
          method: 'POST',
          headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          redirect: 'error',
          signal,
        })
        if (!response.ok) throw new EngineFailed(`answered ${response.status}`)
        return await response.json()
      } catch (error) {
        signal.throwIfAborted()
        throw error instanceof EngineFailed ? error : new EngineFailed('gave no answer')
      } finally {
        asking--
        rest()
      }
    },
  }
}
