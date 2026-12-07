import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { parse } from '@vue/compiler-sfc'
import ts from 'typescript'
import { compareKeys } from './gate.mjs'

const root = fileURLToPath(new URL('../../', import.meta.url))
const read = (file) => readFileSync(new URL('../../' + file, import.meta.url), 'utf8')
const sourceRoot = 'apps/desktop/src/'
const connections = sourceRoot + 'main/connections/'
// Each provider's own folders and entry file, by the ids in the registry.
const adapters = (names) => {
  const id = '(?:' + [...names].join('|') + ')'
  return new RegExp(
    '^(?:apps/desktop/src/main/(?:providers|connections)/' +
      id +
      '/|packages/runtime/src/' +
      id +
      '(?:/|\\.ts$))',
  )
}
// Branches on how a connection signs in, as `file|expression`. The list may only shrink.
const keyBaseline = 'scripts/code-health/baseline/provider-key-branches.json'
const keyNames = /^(?:authMethod|login)$/
// A call may also name whose method it answers with, as `usageAuthMethod()` does.
const keyCalls = /^(?:authMethod|login)$|AuthMethod$/
// The one model-name suffix that was branched on outside its provider (S17).
const suffix = '[1m]'
const code = /\.(?:[cm]?[jt]s|[jt]sx|vue|sql)$/
const tests = /(?:\.(?:test|spec)\.|(?:^|\/)(?:__tests__|__fixtures__|__mocks__|test)\/)/
const compatibility = 'read-by-codex'
const interpolation = 5
const directive = 7
const printer = ts.createPrinter({ removeComments: true })
const equality = new Set([
  ts.SyntaxKind.EqualsEqualsToken,
  ts.SyntaxKind.EqualsEqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsToken,
  ts.SyntaxKind.ExclamationEqualsEqualsToken,
])

// Each entry permits one occurrence of this expression in its named file.
const exceptions = [
  [
    'main/runtime/what-this-agent-was-given.ts',
    "case 'read-by-codex'",
    'Card 47: interpret the origin of a previously stored file kind.',
  ],
  [
    'main/runtime/what-this-agent-was-given.ts',
    "kind === 'read-by-codex'",
    'Card 47: preserve the heading behavior of a previously stored file kind.',
  ],
  [
    'main/db/migrations/0004_no_stream_fragments.sql',
    "json_extract(`payload`, '$.provider') = 'claude'",
    'Historical stream cleanup: preserve non-Claude events.',
  ],
  [
    'main/db/migrations/0000_the_tree.sql',
    '"identity_memory_amendment"."provider" in (\'claude\', \'codex\')',
    'Card 66: frozen original memory amendment schema.',
  ],
  [
    'main/db/migrations/0000_the_tree.sql',
    '"provider_session"."provider" in (\'claude\', \'codex\')',
    'Card 66: frozen original session schema.',
  ],
  [
    'main/db/migrations/0017_memory_restoration.sql',
    "`provider` in ('claude', 'codex')",
    'Card 66: frozen memory restoration schema.',
  ],
  [
    'main/db/migrations/0018_memory_recovery.sql',
    "`provider` in ('claude', 'codex')",
    'Card 66: frozen memory recovery schema.',
  ],
]

function unwrap(node) {
  while (
    ts.isParenthesizedExpression(node) ||
    ts.isAsExpression(node) ||
    ts.isTypeAssertionExpression(node) ||
    ts.isNonNullExpression(node) ||
    ts.isSatisfiesExpression(node)
  ) {
    node = node.expression
  }
  return node
}

function providerNames() {
  const file = 'packages/shared/src/providers.ts'
  const source = ts.createSourceFile(file, read(file), ts.ScriptTarget.Latest)
  const declaration = source.statements
    .filter(ts.isVariableStatement)
    .flatMap((statement) => [...statement.declarationList.declarations])
    .find(({ name }) => ts.isIdentifier(name) && name.text === 'PROVIDER_DESCRIPTORS')
  assert.ok(declaration?.initializer, 'Find PROVIDER_DESCRIPTORS in the shared registry.')
  const descriptors = unwrap(declaration.initializer)
  assert.ok(ts.isArrayLiteralExpression(descriptors) && descriptors.elements.length > 0)
  return new Set(
    descriptors.elements.map((descriptor) => {
      assert.ok(ts.isObjectLiteralExpression(descriptor))
      const id = descriptor.properties.find(
        (property) => ts.isPropertyAssignment(property) && property.name.getText(source) === 'id',
      )
      assert.ok(id && ts.isStringLiteralLike(id.initializer), 'Give each provider a literal id.')
      return id.initializer.text
    }),
  )
}

// The compiler resolves a name to its declaration, so a shadowing binding is not the alias.
function declarations(source) {
  let checker
  return (identifier) => {
    if (!checker) {
      const options = { noLib: true, noResolve: true, allowJs: true }
      const host = { ...ts.createCompilerHost(options), getSourceFile: () => source }
      checker = ts.createProgram([source.fileName], options, host).getTypeChecker()
    }
    return checker.getSymbolAtLocation(identifier)?.valueDeclaration
  }
}

// Looks for provider names (also through a local alias, an inline table and the model suffix) or,
// with `keys`, for sign-in branches.
function scriptFindings(file, text, names, lineOffset = 0, keys = false) {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
  const findings = []
  const declarationOf = declarations(source)
  const provider = (node) => ts.isStringLiteralLike(node) && names.has(node.text)
  const alias = (node) => {
    const declaration = declarationOf(node)
    return Boolean(
      declaration &&
      ts.isVariableDeclaration(declaration) &&
      ts.getCombinedNodeFlags(declaration) & ts.NodeFlags.Const &&
      ts.isIdentifier(declaration.name) &&
      declaration.initializer &&
      provider(unwrap(declaration.initializer)),
    )
  }
  const named = (node) => {
    node = unwrap(node)
    if (provider(node)) return true
    if (!ts.isIdentifier(node)) return false
    return node.text === 'DEFAULT_CONVERSATION_PROVIDER' || alias(node)
  }
  const literal = (node) =>
    ts.isLiteralExpression(unwrap(node)) ||
    [ts.SyntaxKind.NullKeyword, ts.SyntaxKind.TrueKeyword, ts.SyntaxKind.FalseKeyword].includes(
      unwrap(node).kind,
    )
  const providerComparison = (left, right) =>
    (named(left) && !literal(right)) || (named(right) && !literal(left))
  const legacyKind = (node) => {
    node = unwrap(node)
    return ts.isStringLiteralLike(node) && node.text === compatibility
  }
  const signIn = (node) => {
    node = unwrap(node)
    if (ts.isAwaitExpression(node)) node = unwrap(node.expression)
    if (ts.isCallExpression(node)) {
      const callee = unwrap(node.expression)
      const name = ts.isPropertyAccessExpression(callee) ? callee.name : callee
      return ts.isIdentifier(name) && keyCalls.test(name.text)
    }
    return ts.isPropertyAccessExpression(node) && keyNames.test(node.name.text)
  }
  const value = (node) => ts.isStringLiteralLike(unwrap(node))
  // Whether comparing these two chooses behaviour by what is being looked for.
  const branches = keys
    ? (left, right) => (signIn(left) && value(right)) || (signIn(right) && value(left))
    : providerComparison
  const stored = (node) => !keys && legacyKind(node)
  const record = (node, expression = printer.printNode(ts.EmitHint.Unspecified, node, source)) => {
    const { line } = source.getLineAndCharacterOfPosition(node.getStart(source))
    findings.push({ line: lineOffset + line + 1, expression })
  }
  const visit = (node) => {
    if (ts.isBinaryExpression(node) && equality.has(node.operatorToken.kind)) {
      const { left, right } = node
      if (branches(left, right) || stored(left) || stored(right)) record(node)
    }
    if (ts.isSwitchStatement(node)) {
      for (const clause of node.caseBlock.clauses) {
        if (!ts.isCaseClause(clause)) continue
        if (branches(node.expression, clause.expression) || stored(clause.expression)) {
          record(
            clause,
            'case ' + printer.printNode(ts.EmitHint.Expression, clause.expression, source),
          )
        }
      }
    }
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === 'includes' &&
      node.arguments.length
    ) {
      const list = unwrap(node.expression.expression)
      if (
        ts.isArrayLiteralExpression(list) &&
        list.elements.some((entry) => branches(entry, node.arguments[0]))
      )
        record(node)
    }
    if (!keys && ts.isElementAccessExpression(node) && !literal(node.argumentExpression)) {
      const table = unwrap(node.expression)
      if (
        ts.isObjectLiteralExpression(table) &&
        table.properties.some((entry) => entry.name && names.has(entry.name.text))
      )
        record(node)
    }
    if (!keys && suffixOperation(node)) record(node)
    ts.forEachChild(node, visit)
  }
  visit(source)
  return findings
}

function suffixOperation(node) {
  if (node.kind === ts.SyntaxKind.RegularExpressionLiteral) return node.text.includes('\\[1m\\]')
  return (
    ts.isCallExpression(node) &&
    ts.isPropertyAccessExpression(node.expression) &&
    /^(?:endsWith|replace|replaceAll)$/.test(node.expression.name.text) &&
    node.arguments.some((one) => ts.isStringLiteralLike(one) && one.text === suffix)
  )
}

function vueFindings(file, text, names, keys) {
  const { descriptor, errors } = parse(text, { filename: file })
  assert.deepEqual(errors, [], file)
  const findings = []
  const scan = (content, line, lang) => {
    findings.push(...scriptFindings(file + '.' + lang, content, names, line - 1, keys))
  }
  for (const block of [descriptor.script, descriptor.scriptSetup]) {
    if (block) scan(block.content, block.loc.start.line, block.lang ?? 'js')
  }
  const visit = (node) => {
    if (!node) return
    if (node.type === interpolation)
      scan('(' + node.content.content + ')', node.content.loc.start.line, 'ts')
    for (const prop of node.props ?? []) {
      if (prop.type !== directive) continue
      if (!prop.arg?.isStatic && prop.arg)
        scan('(' + prop.arg.content + ')', prop.arg.loc.start.line, 'ts')
      if (prop.exp && prop.name !== 'for' && prop.name !== 'slot') {
        const { content, loc } = prop.exp
        scan(prop.name === 'on' ? content : '(' + content + ')', loc.start.line, 'ts')
      }
    }
    for (const child of node.children ?? []) visit(child)
  }
  visit(descriptor.template?.ast)
  return findings
}

function sqlFindings(text, names) {
  const lexemes =
    /--[^\n]*|\/\*[\s\S]*?\*\/|'(?:''|[^'])*'|`[^`]*`|"(?:""|[^"])*"|\[[^\]]*\]|[a-z_][\w]*|==|!=|<>|[^\s]/gi
  const tokens = [...text.matchAll(lexemes)].filter(([token]) => !/^(?:--|\/\*)/.test(token))
  const values = tokens.map(([token]) => token)
  const sqlProvider = /^(?:provider|"provider"|`provider`|\[provider\])$/i
  const named = (token) => token?.startsWith("'") && names.has(token.slice(1, -1))
  const compare = new Set(['=', '==', '!=', '<>'])
  const findings = []
  const between = (start, end) =>
    text.slice(tokens[start].index, tokens[end].index + values[end].length)
  const record = (start, end) => {
    const expression = between(start, end).replace(/\s+/g, ' ')
    const line = text.slice(0, tokens[start].index).split('\n').length
    findings.push({ line, expression })
  }
  const providerField = (index, direction) => {
    const qualified = values[index + direction] === '.'
    const field = direction > 0 && qualified ? index + 2 : index
    if (sqlProvider.test(values[field])) return qualified ? index + direction * 2 : index
    const first = direction < 0 ? index - 5 : index
    if (
      values[first]?.toLowerCase() === 'json_extract' &&
      values[first + 1] === '(' &&
      values[first + 3] === ',' &&
      values[first + 4] === "'$.provider'" &&
      values[first + 5] === ')'
    ) {
      return direction < 0 ? first : first + 5
    }
    return -1
  }
  for (const [index, value] of values.entries()) {
    if (compare.has(value)) {
      const left = providerField(index - 1, -1)
      const right = providerField(index + 1, 1)
      if (left >= 0 && named(values[index + 1])) record(left, index + 1)
      if (right >= 0 && named(values[index - 1])) record(index - 1, right)
    }
    if (value.toLowerCase() === 'in' && values[index + 1] === '(') {
      const previous = values[index - 1]?.toLowerCase() === 'not' ? index - 2 : index - 1
      const start = providerField(previous, -1)
      const end = values.indexOf(')', index + 2)
      if (start >= 0 && end >= 0 && values.slice(index + 2, end).some(named)) record(start, end)
    }
  }
  return findings
}

test('provider-name branches do not depend on variable names', () => {
  const names = new Set(['claude', 'codex'])
  const code =
    "engine === 'claude'; switch (engine) { case 'codex': break }; ['claude'].includes(engine); ['claude', engine].includes('codex'); [engine].includes('codex'); switch ('codex') { case engine: break }"
  assert.equal(scriptFindings('branch.ts', code, names).length, 6)
  assert.deepEqual(
    scriptFindings(
      'copy.ts',
      "const copy = 'Claude and Codex'; const binding = { claude: 1 }",
      names,
    ),
    [],
  )
  assert.deepEqual(
    scriptFindings(
      'data.ts',
      "['claude', 'codex'].includes('codex'); 'claude' === 'codex'; `codex` !== 'claude'; switch ('codex') { case 'codex': break }; ['claude'].includes(null); if (['claude', engine].includes('custom')) {}",
      names,
    ),
    [],
  )
})

test('hidden forms are branches too, and look-alikes are not', () => {
  const names = new Set(['claude', 'codex'])
  const found = (text, keys) =>
    scriptFindings('form.ts', text, names, 0, keys).map(({ expression }) => expression)
  for (const form of [
    "const C = 'codex'; if (p === C) {}",
    "const C = 'codex'; switch (p) { case C: break }",
    "const C = 'codex' as const; [C].includes(p)",
    '({ claude: a, codex: b })[p]()',
    "model.replace(/\\[1m\\]$/, '')",
    "model.endsWith('[1m]')",
    "model.replace('[1m]', '')",
  ])
    assert.equal(found(form).length, 1, form)
  for (const form of [
    "const C = 'codex'; function f(C) { return p === C }",
    "let C = 'codex'; if (p === C) {}",
    "const C = 'codex'; const D = C; if (p === D) {}",
    "const table = { claude: 1, codex: 2 }; const label = 'claude-opus-5-5[1m]'",
    '({ other: a })[p]',
  ])
    assert.deepEqual(found(form), [], form)
  for (const form of [
    "row.authMethod === 'api-key'",
    "'account' !== auth?.login",
    "switch (state.login) { case 'api-key': break }",
    "['api-key'].includes(connection.authMethod)",
    "usageAuthMethod() === 'api-key'",
    "switch (host.usageAuthMethod(id)) { case 'api-key': break }",
    "['api-key'].includes(row.authMethod?.())",
    "(await auth.login()) === 'account'",
  ])
    assert.equal(found(form, true).length, 1, form)
  for (const form of [
    "refusal.category === 'sign-in'",
    "authMethod === 'api-key'",
    'row.authMethod !== selected',
    'state.login === null',
    "readClaudeLogin() === 'account'",
    'usageAuthMethod() === selected',
    "p === 'codex'",
  ])
    assert.deepEqual(found(form, true), [], form)
})

const sourceFiles = () =>
  execFileSync(
    'git',
    ['ls-files', '-z', '--', 'apps/*/src/**', 'packages/*/src/**', 'plugins/*/src/**'],
    { cwd: root },
  )
    .toString()
    .split('\0')
    .filter((file) => code.test(file) && !tests.test(file))

const findingsIn = (file, names, keys = false) => {
  const text = read(file)
  if (file.endsWith('.sql')) return keys ? [] : sqlFindings(text, names)
  return file.endsWith('.vue')
    ? vueFindings(file, text, names, keys)
    : scriptFindings(file, text, names, 0, keys)
}

test('sign-in branches outside Connections only go down', (t) => {
  const names = providerNames()
  const seen = new Map()
  const keys = []
  for (const file of sourceFiles()) {
    if (file.startsWith(connections)) continue
    for (const { expression } of findingsIn(file, names, true)) {
      const key = file + '|' + expression.replace(/\s+/g, ' ')
      const count = (seen.get(key) ?? 0) + 1
      seen.set(key, count)
      keys.push(count === 1 ? key : key + '|' + count)
    }
  }
  const baseline = JSON.parse(read(keyBaseline))
  const { added, resolved } = compareKeys(baseline, keys)
  t.diagnostic(keys.length + ' sign-in branches; ' + baseline.length + ' listed in ' + keyBaseline)
  for (const key of resolved) t.diagnostic('Resolved, drop from the list: ' + key)
  assert.deepEqual(
    added,
    [],
    'Let the connection decide how it signs in. A moved file may rename its lines in ' +
      keyBaseline,
  )
})

test('desktop provider-name branches stay in the provider layer', (t) => {
  const names = providerNames()
  const own = adapters(names)
  const files = sourceFiles().filter((file) => !own.test(file))
  const allowed = new Map(
    exceptions.map(([file, expression, reason]) => [sourceRoot + file + '\0' + expression, reason]),
  )
  const unexpected = []
  let permitted = 0
  for (const file of files) {
    const findings = findingsIn(file, names)
    for (const { line, expression } of findings) {
      if (allowed.delete(file + '\0' + expression)) permitted++
      else unexpected.push(file + ':' + line + ' ' + expression)
    }
  }
  t.diagnostic(
    'Scanned ' +
      files.length +
      ' files for ' +
      [...names].join(', ') +
      '. Used ' +
      permitted +
      ' of ' +
      exceptions.length +
      ' documented exceptions.',
  )
  assert.deepEqual(unexpected, [], 'Put provider-specific behavior behind a provider operation.')
})
