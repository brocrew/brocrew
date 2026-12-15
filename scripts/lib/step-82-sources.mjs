import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import ts from 'typescript'
import { providerRosterFrom } from './app-source.mjs'

/**
 * What the permission matrix (step 82) reads off the app's source instead of restating it: the
 * providers it runs, the sentence a card with no describable grant says, the result Codex is given
 * for a declined agent tool, and the file each provider's launch publishes its bundle to. Each is a stop, never a default, when its source has moved.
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

  return { providers, cannotDescribeGrant, declinedAgentToolOutput, bundleLeaf }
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
