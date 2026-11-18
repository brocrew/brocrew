import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'
import { expect, it, vi } from 'vitest'

const index = readFileSync(new URL('../src/main/index.ts', import.meta.url), 'utf8')
const parsed = ts.createSourceFile('index.ts', index, ts.ScriptTarget.ESNext, true)
const start = parsed.statements.find(
  (node) =>
    ts.isFunctionDeclaration(node) && node.name?.text === 'startRecordingWhatTheOlderOnesRan',
)!
const owner = parsed.statements.find(
  (node) =>
    ts.isVariableStatement(node) &&
    node.declarationList.declarations.some(
      (decl) => decl.name.getText(parsed) === 'recordingOlderModels',
    ),
)
const lifetime = parsed.statements.find(
  (node) =>
    ts.isVariableStatement(node) &&
    node.declarationList.declarations.some((decl) => decl.name.getText(parsed) === 'lifetime'),
) as ts.VariableStatement
const options = (lifetime.declarationList.declarations[0]!.initializer as ts.CallExpression)
  .arguments[0] as ts.ObjectLiteralExpression
const closing = options.properties.find(
  (node) => ts.isPropertyAssignment(node) && node.name.getText(parsed) === 'closeDatabase',
) as ts.PropertyAssignment
const code = ts.transpileModule(
  (owner?.getText(parsed) ?? '') +
    '\n' +
    start.getText(parsed) +
    '\nglobalThis.begin = startRecordingWhatTheOlderOnesRan;' +
    '\nglobalThis.close = ' +
    closing.initializer.getText(parsed),
  { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } },
).outputText

it.each(['fulfilled', 'rejected'] as const)(
  'root waits for the %s optional pass before seal/native close',
  async (result) => {
    let acknowledge!: (value: { recorded: number; noRecordLeft: number }) => void
    let reject!: (reason: Error) => void
    const pending = new Promise<{ recorded: number; noRecordLeft: number }>((yes, no) => {
      acknowledge = yes
      reject = no
    })
    const order: string[] = []
    const failure = new Error('fictional optional pass failed')
    const warn = vi.fn()
    const info = vi.fn()
    const context: Record<string, unknown> = {
      db: {},
      stopRuntimeHostServices: undefined,
      startingRuntimeHost: undefined,
      hostInitializationCleanupFailure: undefined,
      workspaceDatabase: {
        completions: {
          seal: async () => {
            order.push('seal')
          },
        },
        lifecycle: {
          close: async () => {
            order.push('native close')
          },
        },
      },
      closeDatabase: () => {
        throw new Error('must use the selected module close')
      },
      console: { warn, info },
    }
    runInNewContext(code, context)
    ;(context.begin as (host: { recordWhatTheOlderOnesRan(): typeof pending }) => void)({
      recordWhatTheOlderOnesRan: () => pending,
    })
    const close = (context.close as () => Promise<void>)()
    try {
      await new Promise<void>((resolve) => setImmediate(resolve))
      expect(order).toEqual([])
      if (result === 'fulfilled') acknowledge({ recorded: 2, noRecordLeft: 1 })
      else reject(failure)
      await close
      expect(order).toEqual(['seal', 'native close'])
      expect(context.workspaceDatabase).toBeUndefined()
      expect(context.db).toBeNull()
      expect(warn).toHaveBeenCalledTimes(result === 'rejected' ? 1 : 0)
      if (result === 'rejected')
        expect(warn).toHaveBeenCalledWith(
          'recording what the older conversations ran failed:',
          failure,
        )
      if (result === 'fulfilled') {
        expect(info).toHaveBeenNthCalledWith(1, 'recorded the model of 2 older conversation(s)')
        expect(info).toHaveBeenNthCalledWith(
          2,
          '1 older conversation(s) have no transcript left that names a model',
        )
      }
    } finally {
      acknowledge({ recorded: 0, noRecordLeft: 0 })
      await Promise.allSettled([close])
    }
  },
)
