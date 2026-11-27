import assert from 'node:assert/strict'
import Database from 'better-sqlite3'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { existsSync, statSync } from 'node:fs'
import { Worker, MessageChannel } from 'node:worker_threads'
import { ReaderWorkerLifetime } from '../../src/main/db/reader-worker-lifetime'
import { closeWorkspaceDatabase } from '../../src/main/storage/workspace-closing'
import { createAppLifetime } from '../../src/main/app-lifetime'
import { RuntimeHost } from '../../src/main/runtime/runtime-host'
import { NULL_SESSION_STORE } from '../lib/null-session-store'
import { FakeRuntime } from '@brobot2/runtime/testing'
import { neutralHostDeps, fixtureProviderConfig } from '../lib/host-fixture'

async function main() {
  const root = process.argv[2]!
  const mode = process.argv[3] ?? 'success'
  const file = join(root, 'quit.sqlite')
  const writer = new Database(file)
  writer.pragma('journal_mode=WAL')
  writer.pragma('wal_autocheckpoint=0')
  writer.exec('CREATE TABLE kept(n INTEGER); INSERT INTO kept VALUES(1),(2),(3)')
  const sqliteModule = createRequire(__filename).resolve('better-sqlite3')
  const order: string[] = []
  const { port1, port2 } = new MessageChannel()
  const gate = new Int32Array(new SharedArrayBuffer(8))
  let active!: () => void
  const iterating = new Promise<void>((resolve) => {
    active = resolve
  })
  let unwound = false
  let exited = false
  let workerExitCode: number | undefined
  const workerErrors: string[] = []
  const shutdownErrors: string[] = []
  let finishWrites!: () => void
  const writesReleased = new Promise<void>((resolve) => {
    finishWrites = resolve
  })
  let finalWritesDone = false
  let siblingAdmitted!: () => void
  const siblingClosing = new Promise<void>((resolve) => {
    siblingAdmitted = resolve
  })
  let failed!: () => void
  const failureObserved = new Promise<void>((resolve) => {
    failed = resolve
  })
  let workerExited!: () => void
  const nativeExited = new Promise<void>((resolve) => {
    workerExited = resolve
  })
  let hostClosed = false
  let shutdownFinished = false
  let closeStarted!: () => void
  const closingStarted = new Promise<void>((resolve) => {
    closeStarted = resolve
  })
  let closeSettled = false
  let cancellation: Int32Array | undefined
  let storageStarted = false
  const wal = `${file}-wal`
  const walBeforeQuit = statSync(wal).size
  assert.ok(walBeforeQuit > 0, 'fixture must have committed WAL before Quit')
  const reader = new ReaderWorkerLifetime<
    Record<string, never>,
    Record<string, never>,
    { ok: boolean }
  >(
    () => {
      const worker = new Worker(
        `
      const { parentPort, workerData } = require('node:worker_threads');
      const Database = require(workerData.sqliteModule);
      const db = new Database(workerData.file, { readonly: true });
      const gate = new Int32Array(workerData.gate);
      parentPort.on('message', (message) => {
        if (message.type === 'close') { db.close(); workerData.phase.close(); parentPort.close(); return; }
        const cancelled = new Int32Array(message.cancellation);
        try {
          for (const row of db.prepare('SELECT n FROM kept').iterate()) {
            workerData.phase.postMessage({ active: row.n });
            Atomics.wait(gate, 0, 0);
            if (Atomics.load(cancelled, 0)) break;
          }
        } finally { Atomics.store(gate, 1, 1); }
        parentPort.postMessage({ type: 'read', id: message.id, result: { ok: true } });
      });
      parentPort.postMessage({ type: 'ready' });
    `,
        {
          eval: true,
          workerData: { sqliteModule, file, gate: gate.buffer, phase: port2 },
          transferList: [port2],
        },
      )
      const post = worker.postMessage.bind(worker)
      worker.postMessage = (message, transfer) => {
        if (message.type === 'read') cancellation = new Int32Array(message.cancellation)
        return post(message, transfer)
      }
      const terminate = worker.terminate.bind(worker)
      worker.terminate = () => {
        order.push('forced-termination')
        return terminate()
      }
      port1.on('message', (message) => {
        if (message.active) {
          order.push('active')
          active()
        }
      })
      worker.on('error', (error) => workerErrors.push(error.message))
      worker.once('exit', (code) => {
        workerExitCode = code
        unwound = Atomics.load(gate, 1) === 1
        if (unwound) order.push('unwound')
        exited = true
        order.push('exit')
        workerExited()
      })
      return worker
    },
    Date.now,
    30_000,
    {
      bounds: { restarts: 0, restartWindowMs: 1_000, replyBytes: 1024 },
      unavailable: () => ({ ok: false }),
      accept: (result) =>
        result && typeof result === 'object' && 'ok' in result
          ? (result as { ok: boolean })
          : undefined,
    },
  )
  const outstanding = reader.read({}, {})
  await iterating
  let sessionSequence = 0
  const host = new RuntimeHost({
    store: NULL_SESSION_STORE,
    ...neutralHostDeps(() => root),
    createRuntime: (provider) => new FakeRuntime(provider),
    prepareProviderHome: () => root,
    providerHomePath: () => root,
    resolveCwd: () => root,
    newSessionId: () => `fictional-${++sessionSequence}`,
    readProviderConfig: fixtureProviderConfig,
    workSearchReader: {
      read: async () => ({ ok: false, reason: 'unavailable' }),
      close: () => {
        const closing = reader.close()
        void closing.then(
          () => {
            closeSettled = true
          },
          () => {
            closeSettled = true
          },
        )
        closeStarted()
        return closing
      },
    },
  })
  const sink = {
    ownerId: 'fictional-quit-window',
    alive: true,
    aPersonIsBehindIt: true as const,
    send() {},
    sendLiveness() {},
  }
  const first = await host.createSession({ provider: 'claude' }, sink)
  const sibling = await host.createSession({ provider: 'claude' }, sink)
  const originalClose = host.close.bind(host)
  Reflect.set(host, 'close', async (...args: Parameters<typeof host.close>) => {
    if (args[0] === sibling.sessionId) {
      siblingAdmitted()
      await writesReleased
      writer.exec('INSERT INTO kept VALUES(4)')
      finalWritesDone = true
    }
    await originalClose(...args)
    if (args[0] === first.sessionId && mode === 'session failure') {
      failed()
      throw new Error('fictional session failed')
    }
  })
  if (mode === 'sign-in failure') {
    Reflect.get(host, 'signIns').set('fictional-sign-in', { signIn: {} })
    Reflect.set(host, 'boundedCancel', async () => {
      failed()
      throw new Error('fictional sign-in failed')
    })
  }
  const lifetime = createAppLifetime({
    announceClosing: () => {},
    recordOpenSessions: () => {},
    stopArchiveWork: () => {},
    drainArchiveWork: async () => {},
    closeAllSessions: () => {
      const closing = host.closeAll()
      void closing.then(
        () => {
          hostClosed = true
        },
        () => {
          hostClosed = true
        },
      )
      return closing
    },
    closeDatabase: () => {
      assert.equal(exited, true, 'writer reached checkpoint before reader exit')
      assert.equal(unwound, true, 'native iterator was terminated instead of unwound')
      assert.equal(workerExitCode, 0, 'native worker must exit cleanly')
      assert.deepEqual(workerErrors, [], 'native worker must not emit an error')
      assert.equal(finalWritesDone, true, 'sibling final writes must finish before checkpoint')
      const observedWriter = new Proxy(writer, {
        get(target, key) {
          if (key === 'close')
            return () => {
              target.close()
              assert.ok(statSync(wal).size > 0, 'writer close must leave the WAL for the worker')
              order.push('writer-closed')
            }
          return Reflect.get(target, key, target)
        },
      })
      return closeWorkspaceDatabase(observedWriter, (options) => {
        storageStarted = true
        const worker = new Worker(process.argv[4]!, options)
        worker.on('message', (answer) => {
          if (!answer.ok) return
          assert.equal(existsSync(wal) ? statSync(wal).size : 0, 0)
          order.push('checkpointed-and-closed')
        })
        worker.once('exit', (code) => {
          assert.equal(code, 0)
          assert.equal(shutdownFinished, false)
          order.push('storage-exit')
        })
        return worker
      })
    },
    quit: () => {},
    exit: (code) => {
      throw new Error(`unexpected exit ${code}`)
    },
    armLastResort: () => {},
    log: (message, error) => {
      if (error)
        shutdownErrors.push(
          error instanceof AggregateError
            ? `${String(error)}: ${error.errors.map(String).join('; ')}`
            : String(error),
        )
    },
    now: Date.now,
  })
  lifetime.beforeQuit({ preventDefault() {} })
  const shutdown = lifetime.shuttingDown!
  void shutdown.then(
    () => {
      shutdownFinished = true
    },
    () => {
      shutdownFinished = true
    },
  )
  lifetime.beforeQuit({ preventDefault() {} })
  try {
    await Promise.race([
      Promise.all([
        closingStarted,
        siblingClosing,
        mode === 'success' ? Promise.resolve() : failureObserved,
      ]),
      nativeExited.then(() => {
        throw new Error('native worker exited before held shutdown phases were observed')
      }),
      shutdown.then(() => {
        throw new Error('shutdown finished before held shutdown phases were observed')
      }),
    ])
    assert.equal(Atomics.load(gate, 0), 0)
    assert.equal(Atomics.load(gate, 1), 0)
    assert.equal(hostClosed, false)
    assert.equal(shutdownFinished, false)
    assert.equal(Atomics.load(cancellation!, 0), 1, 'Quit must cancel the actual posted read')
    assert.equal(closeSettled, false, 'join must remain pending while iterator is held')
    assert.equal(exited, false)
    assert.equal(storageStarted, false)
    assert.equal(writer.open, true)
    Atomics.store(gate, 0, 1)
    Atomics.notify(gate, 0)
    await nativeExited
    // Give completed exit/host continuations one event-loop turn; no elapsed-time wait.
    await new Promise<void>((resolve) => setImmediate(resolve))
    assert.equal(workerExitCode, 0)
    assert.deepEqual(workerErrors, [])
    assert.equal(unwound, true)
    assert.equal(finalWritesDone, false)
    assert.equal(hostClosed, false, 'host returned before sibling final writes')
    assert.equal(shutdownFinished, false)
    assert.equal(storageStarted, false, 'checkpoint worker started before final writes')
    assert.equal(writer.open, true)
    finishWrites()
    await shutdown
  } finally {
    Atomics.store(gate, 0, 1)
    Atomics.notify(gate, 0)
    port1.close()
    finishWrites()
    await host.closeAll().catch(() => {})
    await reader.close()
    if (writer.open) writer.close()
  }
  assert.equal((await outstanding).ok, false)
  assert.equal(writer.open, false)
  const reopened = new Database(file)
  assert.deepEqual(reopened.prepare('SELECT n FROM kept ORDER BY n').all(), [
    { n: 1 },
    { n: 2 },
    { n: 3 },
    { n: 4 },
  ])
  assert.equal(reopened.pragma('integrity_check', { simple: true }), 'ok')
  reopened.close()
  assert.equal(existsSync(wal) ? statSync(wal).size : 0, 0)
  assert.deepEqual(order, [
    'active',
    'unwound',
    'exit',
    'writer-closed',
    'checkpointed-and-closed',
    'storage-exit',
  ])
  assert.equal(shutdownErrors.length, mode === 'success' ? 0 : 1)
  if (mode !== 'success')
    assert.ok(
      shutdownErrors[0]!.includes(
        mode === 'sign-in failure' ? 'fictional sign-in failed' : 'fictional session failed',
      ),
    )
  assert.equal(workerExitCode, 0)
  assert.deepEqual(workerErrors, [])
  console.log(
    JSON.stringify({
      mode,
      order,
      workerExitCode,
      workerErrors,
      shutdownErrors,
      committedValues: [1, 2, 3, 4],
      integrity: 'ok',
      walBeforeQuit,
    }),
  )
}
void main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
