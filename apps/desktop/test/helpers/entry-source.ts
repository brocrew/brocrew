import { readFileSync } from 'node:fs'
import ts from 'typescript'

export const index = readFileSync(new URL('../../src/main/index.ts', import.meta.url), 'utf8')
export const parsed = ts.createSourceFile('index.ts', index, ts.ScriptTarget.ESNext, true)
const recovery = ts.createSourceFile(
  'workspace-startup-recovery.ts',
  readFileSync(new URL('../../src/main/workspace-startup-recovery.ts', import.meta.url), 'utf8'),
  ts.ScriptTarget.ESNext,
  true,
)
export const recoveryFactory = recovery.statements.find(
  (node) => ts.isFunctionDeclaration(node) && node.name?.text === 'createWorkspaceStartupRecovery',
) as ts.FunctionDeclaration
