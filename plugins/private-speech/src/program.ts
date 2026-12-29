import { spawn } from 'node:child_process'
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
  files: () => { model: string; sound: string; options: readonly string[] } | undefined,
  logger: Logger,
  { idleMs = IDLE_MS, startMs = START_MS } = {},
) {
  interface Running {
    /** Where it answers, once it has started. */
    address: Promise<string>
    /** Ends it at once, also while it is still starting. */
    end: () => Promise<unknown>
  }
  let running: Running | undefined
  let idle: NodeJS.Timeout | undefined
  let asking = 0

  function launch(): Running {
    let ended = false
    let gone = false
    let kill = () => {}
    let exited: Promise<unknown> = Promise.resolve()
    const forget = () => {
      if (running === mine) running = undefined
    }
    async function begin() {
      const engine = files()
      if (!engine) throw new EngineFailed('not downloaded')
      const [target, port] = await Promise.all([
        installProgram('speech-engine', program, sha256, bin),
        freePort(),
      ])
      if (ended) throw new EngineFailed('ended')
      const args = ['-m', engine.model, '--mmproj', engine.sound, ...engine.options]
      args.push('-np', '1', '--offline', '--log-disable')
      args.push('--host', '127.0.0.1', '--port', String(port))
      const closed = process.platform === 'darwin'
      const child = spawn(
        closed ? '/usr/bin/sandbox-exec' : target,
        closed ? ['-p', CLOSED_OFF, target, ...args] : args,
        {
          cwd: scratch,
          env: programEnvironment(home, scratch),
          stdio: 'ignore',
          windowsHide: true,
        },
      )
      kill = () => void child.kill('SIGKILL')
      // However this plugin ends by itself, its engine goes with it.
      process.once('exit', kill)
      exited = new Promise<void>((resolve) => {
        child.once('exit', () => resolve())
        // Without a number it never ran.
        child.once('error', () => child.pid === undefined && resolve())
      }).then(() => {
        gone = true
        process.off('exit', kill)
        forget()
      })
      const address = `http://127.0.0.1:${port}`
      const until = Date.now() + startMs
      while (!gone && Date.now() < until) {
        const ready = await fetch(`${address}/health`, { signal: AbortSignal.timeout(2000) }).then(
          ({ ok }) => ok,
          () => false,
        )
        if (ready) return address
        await pause(100)
      }
      if (ended) throw new EngineFailed('ended')
      logger.warn('engine did not start', { gone })
      kill()
      await exited
      throw new NotStarted('did not start')
    }
    const address = begin()
    address.catch(forget)
    const mine = {
      address,
      end: () => {
        ended = true
        forget()
        kill()
        return exited
      },
    }
    return mine
  }

  const started = () => (running ??= launch()).address
  const rest = () => {
    clearTimeout(idle)
    if (asking === 0) idle = setTimeout(() => void stop(), idleMs).unref()
  }
  async function stop() {
    clearTimeout(idle)
    await running?.end()
  }

  return {
    stop,
    /**
     * Starts it once ahead of need. The very first start on a computer takes about 17 seconds, later
     * ones one, and nobody should wait for that with a recording in hand.
     */
    prepare: () => void started().then(rest, () => undefined),
    /** Sends one request to the engine and gives back its answer, as `read` takes it. */
    async ask<T>(
      path: string,
      body: unknown,
      signal: AbortSignal,
      read: (response: Response) => Promise<T>,
    ): Promise<T> {
      clearTimeout(idle)
      asking++
      try {
        const address = await started()
        signal.throwIfAborted()
        const response = await fetch(address + path, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          redirect: 'error',
          signal,
        })
        if (!response.ok) throw new EngineFailed(`answered ${response.status}`)
        return await read(response)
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
