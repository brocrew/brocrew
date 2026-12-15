import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import ts from 'typescript'
import { providerRosterFrom } from './app-source.mjs'

/**
 * What the permission matrix (step 82) reads off the app's source instead of restating it: the
 * providers it runs, the sentence a card with no describable grant says, the result Codex is given
 * for a declined agent tool, the file each provider's launch publishes its bundle to, and which
 * provider asks before an agent's give_work and interrupt_agent run. Each is a stop, never a default, when its source has moved.
 */
export function derivedFromSource(repoRoot) {
  const read = (path, what) => {
    try {
      return readFileSync(join(repoRoot, path), 'utf8')
    } catch (error) {
      throw new Error(`${what} could not be derived: ${path} cannot be read`, { cause: error })
    }
  }
  const providers = providerRosterFrom(
    read('packages/shared/src/providers.ts', 'the provider roster'),
  ).map((entry) => entry.provider)

  const cannotDescribeGrant = read(
    'apps/desktop/src/renderer/src/lib/permission-offer.ts',
    'the could-not-describe-the-grant sentence',
  ).match(/'could-not-describe-the-grant':\s*'([^']*)'/)?.[1]
  if (typeof cannotDescribeGrant !== 'string') {
    throw new Error(
      'the could-not-describe-the-grant sentence could not be derived from permission-offer.ts',
    )
  }

  const declined = read(
    'packages/runtime/src/codex/runtime-parts/server-requests.ts',
    'the Codex declined-agent-tool result',
  ).match(/function declinedToolCall\(tool: string\)[\s\S]*?text:\s*`([^`]*)\$\{tool\}([^`]*)`/)
  if (declined === null) {
    throw new Error('the Codex declined-agent-tool result could not be derived from source')
  }
  const declinedAgentToolOutput = (tool) => `${declined[1]}${tool}${declined[2]}`

  // Each provider names its bundle file in its own exported instructions, as a literal or as a
  // constant imported from its layout.
  const bundleLeaf = Object.fromEntries(
    providers.map((provider) => [
      provider,
      bundleLeafFrom(
        read(
          `apps/desktop/src/main/providers/${provider}/instructions.ts`,
          `the ${provider} bundle file`,
        ),
        read(
          `apps/desktop/src/main/providers/${provider}/layout.mjs`,
          `the ${provider} bundle file`,
        ),
      ),
    ]),
  )

  const codexCalls = read(
    'packages/runtime/src/codex/runtime-parts/agent-tool-call.ts',
    'who asks before an agent tool',
  )
  const giveAsksFirst = agentToolAsksFirstFrom(
    'give_work',
    read('apps/desktop/src/main/runtime/tool-families/launch.ts', 'who asks before a give'),
    codexCalls,
  )
  const interruptAsksFirst = agentToolAsksFirstFrom(
    'interrupt_agent',
    read(
      'apps/desktop/src/main/runtime/tool-families/messaging.ts',
      'who asks before an interrupt',
    ),
    codexCalls,
  )

  return {
    providers,
    cannotDescribeGrant,
    declinedAgentToolOutput,
    bundleLeaf,
    giveAsksFirst,
    interruptAsksFirst,
  }
}

const unwrapped = (node) => {
  let inner = node
  while (
    inner &&
    (ts.isAsExpression(inner) ||
      ts.isSatisfiesExpression(inner) ||
      ts.isParenthesizedExpression(inner))
  ) {
    inner = inner.expression
  }
  return inner
}

const exportedConst = (tree, name) =>
  tree.statements
    .filter(ts.isVariableStatement)
    .filter((statement) => statement.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword))
    .flatMap((statement) => [...statement.declarationList.declarations])
    .find((one) => ts.isIdentifier(one.name) && one.name.text === name)?.initializer

/**
 * The bundle file a provider's launch publishes: `bundleLeaf` of the exported `instructions`
 * object, a string literal or an identifier bound to a string constant that the provider's layout
 * file exports and the instructions file imports from `./layout.mjs`. Read from the syntax, so a
 * comment or another object that also says `bundleLeaf` is never taken for it.
 */
export function bundleLeafFrom(instructionsSource, layoutSource) {
  const fail = () => {
    throw new Error('the bundle file could not be derived from the provider’s instructions')
  }
  const tree = ts.createSourceFile(
    'instructions.ts',
    instructionsSource,
    ts.ScriptTarget.Latest,
    true,
  )
  const object = unwrapped(exportedConst(tree, 'instructions'))
  if (!object || !ts.isObjectLiteralExpression(object)) return fail()
  const named = object.properties.find(
    (entry) =>
      ts.isPropertyAssignment(entry) &&
      (ts.isIdentifier(entry.name) || ts.isStringLiteral(entry.name)) &&
      entry.name.text === 'bundleLeaf',
  )?.initializer
  const value = unwrapped(named)
  if (value && ts.isStringLiteral(value)) return value.text
  if (!value || !ts.isIdentifier(value)) return fail()
  const imported = tree.statements
    .filter(ts.isImportDeclaration)
    .filter(
      (statement) =>
        ts.isStringLiteral(statement.moduleSpecifier) &&
        statement.moduleSpecifier.text === './layout.mjs',
    )
    .some((statement) => {
      const bindings = statement.importClause?.namedBindings
      return (
        bindings !== undefined &&
        ts.isNamedImports(bindings) &&
        bindings.elements.some(
          (element) =>
            element.name.text === value.text &&
            (element.propertyName?.text ?? element.name.text) === value.text,
        )
      )
    })
  if (!imported) return fail()
  const layout = ts.createSourceFile('layout.mjs', layoutSource, ts.ScriptTarget.Latest, true)
  const declared = unwrapped(exportedConst(layout, value.text))
  return declared && ts.isStringLiteral(declared) ? declared.text : fail()
}

const NOTHING_UNCOVERED = 'nothing-its-rails-do-not-cover'

const stringNamed = (node) =>
  node && (ts.isIdentifier(node) || ts.isStringLiteral(node)) ? node.text : null

/**
 * Which provider asks the person before an agent tool runs. Claude asks unless the tool's rails
 * cover it. Codex leaves the coordination calls its list names to the app's own handlers, and asks
 * for the rest on the same rule. Read from the syntax: the tool's own `beyondItsRails`, and the
 * `call.tool === '<tool>'` test inside Codex's `appCoordination`.
 */
export function agentToolAsksFirstFrom(tool, toolSource, codexCallSource) {
  const fail = () => {
    throw new Error(
      'who asks before an agent tool could not be derived from the agent-tool sources',
    )
  }
  const launch = ts.createSourceFile('tools.ts', toolSource, ts.ScriptTarget.Latest, true)
  let rails = null
  const lookForRails = (node) => {
    if (ts.isObjectLiteralExpression(node)) {
      const own = (name) =>
        node.properties.find(
          (entry) => ts.isPropertyAssignment(entry) && stringNamed(entry.name) === name,
        )?.initializer
      const named = unwrapped(own('name'))
      const covered = unwrapped(own('beyondItsRails'))
      if (named && ts.isStringLiteral(named) && named.text === tool) {
        rails = covered && ts.isStringLiteral(covered) ? covered.text : null
      }
    }
    ts.forEachChild(node, lookForRails)
  }
  lookForRails(launch)
  if (rails === null) return fail()

  const codex = ts.createSourceFile(
    'agent-tool-call.ts',
    codexCallSource,
    ts.ScriptTarget.Latest,
    true,
  )
  let listed = null
  const lookForList = (node) => {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.name.text === 'appCoordination' &&
      node.initializer
    ) {
      listed = false
      // The list is `<namespace check> && (<alternative> || ...)`. An alternative is a standalone
      // `call.tool === '<name>'`, or a chain of `===` tests joined by `&&` (a tool with a condition
      // of its own). The tool being read must be a standalone alternative: named with a condition,
      // negated, or on another object, it is a shape this reader does not know, so it stops.
      const bare = (inner) => {
        let one = inner
        while (ts.isParenthesizedExpression(one)) one = one.expression
        return one
      }
      const isTest = (inner, receiver, property) =>
        ts.isBinaryExpression(inner) &&
        inner.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken &&
        ts.isPropertyAccessExpression(inner.left) &&
        ts.isIdentifier(inner.left.expression) &&
        inner.left.expression.text === receiver &&
        inner.left.name.text === property
      const split = (inner, operator) => {
        const one = bare(inner)
        return ts.isBinaryExpression(one) && one.operatorToken.kind === operator
          ? [...split(one.left, operator), ...split(one.right, operator)]
          : [one]
      }
      const both = split(node.initializer, ts.SyntaxKind.AmpersandAmpersandToken)
      if (both.length !== 2) return fail()
      const namespaces = split(both[0], ts.SyntaxKind.BarBarToken)
      // Exactly "no namespace, or this server's": `call.namespace === null` and
      // `call.namespace === context.tools?.server`.
      const sides = namespaces.map((one) => isTest(one, 'call', 'namespace') && one.right)
      if (
        sides.length !== 2 ||
        !sides[0] ||
        sides[0].kind !== ts.SyntaxKind.NullKeyword ||
        !sides[1] ||
        sides[1].getText(codex) !== 'context.tools?.server'
      ) {
        return fail()
      }
      for (const alternative of split(both[1], ts.SyntaxKind.BarBarToken)) {
        const conditions = split(alternative, ts.SyntaxKind.AmpersandAmpersandToken)
        if (
          !conditions.every(
            (one) =>
              ts.isBinaryExpression(one) &&
              one.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken,
          )
        ) {
          return fail()
        }
        const named = conditions.filter(
          (one) =>
            isTest(one, 'call', 'tool') && ts.isStringLiteral(one.right) && one.right.text === tool,
        )
        if (named.length > 0 && conditions.length !== 1) return fail()
        if (named.length > 0) listed = true
        if (conditions.some((one) => !isTest(one, 'call', 'tool')) && conditions.length === 1) {
          return fail()
        }
      }
    }
    ts.forEachChild(node, lookForList)
  }
  lookForList(codex)
  if (listed === null) return fail()

  const railsAsk = rails !== NOTHING_UNCOVERED
  return { claude: railsAsk, codex: railsAsk && !listed }
}
