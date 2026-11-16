import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'
import { expect, it, vi } from 'vitest'

const source = ts.createSourceFile(
  'index.ts',
  readFileSync(new URL('../src/main/index.ts', import.meta.url), 'utf8'),
  ts.ScriptTarget.ESNext,
  true,
)
const declaration = source.statements.find(
  (node) => ts.isFunctionDeclaration(node) && node.name?.text === 'stopRecoveryWork',
)!

function gate() {
  let resolve!: () => void
  const promise = new Promise<void>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

function drain(
  workerStop: () => Promise<void>,
  historyClose: () => Promise<void>,
  jobs: readonly Promise<unknown>[] = [],
) {
  const abort = new AbortController()
  const close = vi.fn(historyClose)
  const context: Record<string, unknown> = {
    recoveryCaptureAbort: abort,
    recoveryCalls: { close },
    launchCompaction: { stop: workerStop },
    recoveryCopyHasher: { stop: async () => undefined },
    recoveryCopyVerifier: { stop: async () => undefined },
    recoveryWork: new Set(jobs),
    stoppingRecoveryWork: null,
  }
  runInNewContext(
    ts.transpileModule(`${declaration.getText(source)}; globalThis.stop = stopRecoveryWork`, {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
    }).outputText,
    context,
  )
  return { stop: context.stop as () => Promise<void>, abort, close }
}

const nextTurn = () => new Promise<void>((resolve) => setImmediate(resolve))

it('joins worker exit and admitted recovery cleanup even when history close rejects first', async () => {
  const worker = gate()
  const cleanup = gate()
  const failure = new Error('reader close failed')
  const owner = drain(
    () => worker.promise,
    async () => {
      throw failure
    },
    [cleanup.promise],
  )
  let settled = false
  const closing = owner.stop()
  const outcome = closing.then(
    () => {
      settled = true
      return null
    },
    (error: unknown) => {
      settled = true
      return error
    },
  )
  try {
    await nextTurn()
    expect(owner.abort.signal.aborted).toBe(true)
    expect(settled).toBe(false)
    worker.resolve()
    await nextTurn()
    expect(settled).toBe(false)
    cleanup.resolve()
    expect(await outcome).toBe(failure)
    expect(owner.stop()).toBe(closing)
    expect(owner.close).toHaveBeenCalledTimes(1)
  } finally {
    worker.resolve()
    cleanup.resolve()
    await outcome
  }
})

it('joins a pending history close while retaining the original worker-drain failure', async () => {
  const history = gate()
  const workerFailure = new Error('worker stop failed')
  const historyFailure = new Error('reader close failed')
  const owner = drain(
    async () => {
      throw workerFailure
    },
    async () => {
      await history.promise
      throw historyFailure
    },
  )
  let settled = false
  const closing = owner.stop()
  const outcome = closing.catch((error: unknown) => {
    settled = true
    return error
  })
  try {
    await nextTurn()
    expect(settled).toBe(false)
    history.resolve()
    expect(await outcome).toBe(workerFailure)
    expect(owner.stop()).toBe(closing)
    expect(owner.close).toHaveBeenCalledTimes(1)
  } finally {
    history.resolve()
    await outcome
  }
})
