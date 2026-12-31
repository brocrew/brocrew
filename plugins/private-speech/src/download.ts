import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { retryAsync } from '../../shared/atomic-file.js'
import type { Logger } from '../../shared/logger.js'
import type { Engine, EngineFile } from './engine.js'

/** What the settings page shows of an engine. Bytes are of the whole engine. */
export type EngineState =
  | { state: 'none' | 'ready' | 'checking' }
  /** `done` is what arrived whole and is kept. */
  | { state: 'damaged'; done: number }
  /** `missing` is what has to be freed on the disk. */
  | { state: 'no-room'; missing: number }
  | { state: 'downloading'; done: number }
  /** Broken off: by the person, a lost connection, or because BroCrew closed. */
  | { state: 'stopped'; done: number; lost: boolean }

class Damaged extends Error {}
class NoRoom extends Error {}

/** Left free beside the engine itself. */
const SPARE_BYTES = 300_000_000
/** A connection that brings nothing for this long is lost. */
const SILENCE_MS = 60_000

/**
 * Brings an engine into the plugin's folder and keeps it. A file gets its real name only after its
 * fingerprint was checked, so whatever stands there is whole. What has arrived of a broken-off
 * download is kept, and the next one goes on from there.
 */
export function engineStore(
  home: string,
  engine: Engine,
  logger: Logger,
  {
    freeBytes = (folder: string) => {
      const { bavail, bsize } = fs.statfsSync(folder)
      return bavail * bsize
    },
    silenceMs = SILENCE_MS,
    onWhole = () => {},
  } = {},
) {
  const folder = path.join(home, 'engines', engine.id)
  const total = engine.files.reduce((sum, file) => sum + file.bytes, 0)
  const whole = ({ name }: EngineFile) => path.join(folder, name)
  const partial = (file: EngineFile) => `${whole(file)}.part`
  const size = (file: string) => fs.statSync(file, { throwIfNoEntry: false })?.size ?? 0
  const isWhole = (file: EngineFile) => size(whole(file)) === file.bytes
  const arrived = () =>
    engine.files.reduce(
      (sum, file) => sum + (isWhole(file) ? file.bytes : Math.min(size(partial(file)), file.bytes)),
      0,
    )

  const missing = () => total - arrived() + SPARE_BYTES - freeBytes(folder)

  let running: { stop: AbortController; done: Promise<void> } | undefined
  let checking = false
  let deleting: Promise<void> | undefined
  /** How the last download ended, when it didn't end well. */
  let ended: 'lost' | 'damaged' | 'no-room' | undefined

  async function fetchFile(file: EngineFile, stop: AbortSignal) {
    let have = size(partial(file))
    if (have > file.bytes) {
      fs.rmSync(partial(file), { force: true })
      have = 0
    }
    if (have === file.bytes) return
    const silent = new AbortController()
    let timer: NodeJS.Timeout | undefined
    const heard = () => {
      clearTimeout(timer)
      timer = setTimeout(() => silent.abort(), silenceMs)
    }
    heard()
    try {
      const response = await fetch(file.url, {
        headers: have ? { Range: `bytes=${have}-` } : {},
        signal: AbortSignal.any([stop, silent.signal]),
      })
      // A server that sends the whole file again starts it afresh.
      const goesOn =
        response.status === 206 &&
        response.headers.get('content-range') === `bytes ${have}-${file.bytes - 1}/${file.bytes}`
      if (!response.body || !(goesOn || response.status === 200))
        throw new Error(`answered ${response.status}`)
      const into = await fs.promises.open(partial(file), goesOn ? 'a' : 'w', 0o600)
      try {
        let bytes = goesOn ? have : 0
        for await (const part of response.body) {
          heard()
          bytes += part.byteLength
          if (bytes > file.bytes) throw new Damaged()
          await into.writeFile(part)
        }
        if (bytes < file.bytes) throw new Error('ended early')
        await into.sync()
      } finally {
        await into.close()
      }
    } finally {
      clearTimeout(timer)
    }
  }

  async function checkFile(file: EngineFile, stop: AbortSignal) {
    const hash = createHash('sha256')
    for await (const part of fs.createReadStream(partial(file), { signal: stop })) hash.update(part)
    if (hash.digest('hex') !== file.sha256) throw new Damaged()
    await retryAsync(() => fs.renameSync(partial(file), whole(file)))
  }

  async function bring(stop: AbortSignal) {
    try {
      fs.mkdirSync(folder, { recursive: true, mode: 0o700 })
      if (missing() > 0) throw new NoRoom()
      for (const file of engine.files) if (!isWhole(file)) await fetchFile(file, stop)
      checking = true
      for (const file of engine.files) if (!isWhole(file)) await checkFile(file, stop)
      onWhole()
    } catch (error) {
      if (stop.aborted) return
      if (error instanceof Damaged) {
        for (const file of engine.files) fs.rmSync(partial(file), { force: true })
        ended = 'damaged'
      } else if (error instanceof NoRoom || (error as NodeJS.ErrnoException).code === 'ENOSPC')
        ended = 'no-room'
      else ended = 'lost'
      logger.warn('engine download ended', { ended })
    } finally {
      checking = false
    }
  }

  const isReady = () => engine.files.every(isWhole)
  return {
    total,
    state(): EngineState {
      if (checking) return { state: 'checking' }
      if (running) return { state: 'downloading', done: arrived() }
      if (isReady()) return { state: 'ready' }
      if (ended === 'damaged') return { state: ended, done: arrived() }
      // Rounded up to the next tenth of a GB, as the page shows it.
      if (ended === 'no-room')
        return { state: ended, missing: Math.ceil(Math.max(missing(), 1) / 1e8) * 1e8 }
      const done = arrived()
      return done || ended ? { state: 'stopped', done, lost: ended === 'lost' } : { state: 'none' }
    },
    /** Where the engine's two files stand, once they are whole. */
    files: () =>
      isReady() && !deleting
        ? {
            model: whole(engine.files[0]),
            sound: whole(engine.files[1]),
            options: engine.options,
          }
        : undefined,
    /** Starts the download, or goes on with a broken-off one. A second press joins the first. */
    download() {
      if (running || deleting || isReady()) return
      ended = undefined
      const stop = new AbortController()
      const done = bring(stop.signal).finally(() => {
        running = undefined
      })
      running = { stop, done }
    },
    async stop() {
      running?.stop.abort()
      await running?.done
    },
    /** Deletes everything that was downloaded. `letGo` first ends whatever still uses it. */
    async remove(letGo: () => Promise<void>) {
      deleting ??= (async () => {
        running?.stop.abort()
        await running?.done
        await letGo()
        await fs.promises.rm(folder, { recursive: true, force: true, maxRetries: 10 })
        ended = undefined
      })().finally(() => {
        deleting = undefined
      })
      await deleting
    },
  }
}

/** Whether local setup is present; downloading includes its final file check. */
export function downloadReadiness(store: Pick<ReturnType<typeof engineStore>, 'files' | 'state'>) {
  if (store.files()) return { ready: true as const }
  return {
    ready: false as const,
    downloading: ['downloading', 'checking'].includes(store.state().state),
  }
}
