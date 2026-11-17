import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'
import { expect, it, vi } from 'vitest'
import { createDatabaseCompletionOrder } from '../src/main/database/frontend/completion-order'

const index = readFileSync(new URL('../src/main/index.ts', import.meta.url), 'utf8')
const parsed = ts.createSourceFile('index.ts', index, ts.ScriptTarget.ESNext, true)
const read = parsed.statements.find((node) =>
  ts.isFunctionDeclaration(node) && node.name?.text === 'readAppInfo',
)!
const code = ts.transpileModule(
  read.getText(parsed) + '\nglobalThis.read = readAppInfo;',
  { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } },
).outputText

function root(counts: () => Promise<{ migrationsApplied: number | null; providerSessionCount: number }>) {
  const completions = createDatabaseCompletionOrder()
  const parsedInfo = vi.fn((info: unknown) => info)
  const identity = vi.fn(() => ({ id: 'fictional-build' }))
  const context: Record<string, unknown> = {
    workspaceDatabase: { completions, facts: { counts } },
    app: { getPath: (name: string) => `/fictional/${name}`, getVersion: () => '0.2.30', isPackaged: true },
    otherDataFolder: () => null,
    defaultDataFolder: (path: string) => path,
    windowTitleFor: () => 'BroCrew',
    presentation: {},
    workspaceOf: () => ({ name: 'fictional' }),
    shownVersion: (version: string) => version,
    buildIdentity: identity,
    buildBranches: () => [],
    appInfoSchema: { parse: parsedInfo },
  }
  runInNewContext(code, context)
  return {
    completions, context, parsedInfo, identity,
    read: context.read as () => Promise<{ db: { migrationsApplied: number; providerSessionCount: number } }>,
  }
}

it.each([null, 7])('App Info owns its count acknowledgement and keeps migration %s normalization', async (migrationsApplied) => {
  let acknowledge!: (counts: { migrationsApplied: number | null; providerSessionCount: number }) => void
  const pending = new Promise<{ migrationsApplied: number | null; providerSessionCount: number }>((yes) => {
    acknowledge = yes
  })
  const counts = vi.fn(() => pending)
  const app = root(counts)
  const reading = app.read()
  let closed = false
  const closing = app.completions.seal().then(() => { closed = true })
  try {
    await new Promise<void>((resolve) => setImmediate(resolve))
    expect(counts).toHaveBeenCalledTimes(1)
    expect(closed).toBe(false)
    expect(app.parsedInfo).not.toHaveBeenCalled()
    expect(app.identity).not.toHaveBeenCalled()
    acknowledge({ migrationsApplied, providerSessionCount: 3 })
    expect((await reading).db).toEqual({ migrationsApplied: migrationsApplied ?? 0, providerSessionCount: 3 })
    await closing
    expect(closed).toBe(true)
    expect(app.parsedInfo).toHaveBeenCalledTimes(1)
  } finally {
    acknowledge({ migrationsApplied, providerSessionCount: 3 })
    await Promise.allSettled([reading, closing])
  }
})

it('retains a count rejection and permits the next independent App Info read', async () => {
  const failure = new Error('fictional session count failed')
  const counts = vi.fn()
    .mockRejectedValueOnce(failure)
    .mockResolvedValueOnce({ migrationsApplied: 2, providerSessionCount: 4 })
  const app = root(counts)
  await expect(app.read()).rejects.toBe(failure)
  expect(app.parsedInfo).not.toHaveBeenCalled()
  expect(app.identity).not.toHaveBeenCalled()
  expect((await app.read()).db).toEqual({ migrationsApplied: 2, providerSessionCount: 4 })
  expect(counts).toHaveBeenCalledTimes(2)
})

it('keeps the uninitialised database failure ahead of any count or metadata read', async () => {
  const counts = vi.fn(async () => ({ migrationsApplied: 0, providerSessionCount: 0 }))
  const app = root(counts)
  app.context.workspaceDatabase = undefined
  await expect(app.read()).rejects.toThrow('Database not initialised')
  expect(counts).not.toHaveBeenCalled()
  expect(app.identity).not.toHaveBeenCalled()
  expect(app.parsedInfo).not.toHaveBeenCalled()
})
