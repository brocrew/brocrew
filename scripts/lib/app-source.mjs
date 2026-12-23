import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

/**
 * Read the provider list from the app's source instead of restating it.
 * Plain `.mjs` tools cannot import desktop TypeScript directly.
 */

const PROVIDERS = join(
  dirname(fileURLToPath(import.meta.url)),
  '../../packages/shared/src/providers.ts',
)

function descriptorRowsFrom(source) {
  const tree = ts.createSourceFile('providers.ts', source, ts.ScriptTarget.Latest, true)
  const declaration = tree.statements
    .filter(ts.isVariableStatement)
    .flatMap((statement) => statement.declarationList.declarations)
    .find((entry) => ts.isIdentifier(entry.name) && entry.name.text === 'PROVIDER_DESCRIPTORS')
  let array = declaration?.initializer
  while (
    array &&
    (ts.isAsExpression(array) ||
      ts.isSatisfiesExpression(array) ||
      ts.isParenthesizedExpression(array))
  ) {
    array = array.expression
  }
  if (!array || !ts.isArrayLiteralExpression(array)) {
    throw new Error('The provider registry is not a readable array declaration.')
  }
  return array.elements
}

function descriptorProperty(object, key) {
  if (!ts.isObjectLiteralExpression(object)) return undefined
  return object.properties.find(
    (entry) =>
      ts.isPropertyAssignment(entry) &&
      (ts.isIdentifier(entry.name) || ts.isStringLiteral(entry.name)) &&
      entry.name.text === key,
  )?.initializer
}

/** Literal ids and display names in the same order as the app's provider registry. */
export function providerRosterFrom(source) {
  const seen = new Set()
  const roster = descriptorRowsFrom(source).map((row) => {
    const id = descriptorProperty(row, 'id')
    const name = descriptorProperty(row, 'displayName')
    if (
      !id ||
      !ts.isStringLiteral(id) ||
      !id.text ||
      seen.has(id.text) ||
      !name ||
      !ts.isStringLiteral(name) ||
      !name.text
    ) {
      throw new Error('The provider registry has an unreadable or duplicate roster entry.')
    }
    seen.add(id.text)
    return { provider: id.text, name: name.text }
  })
  if (roster.length === 0) throw new Error('The provider registry has no roster entries.')
  return roster
}

export function providerRoster() {
  return providerRosterFrom(readFileSync(PROVIDERS, 'utf8'))
}

export function launchSetupProbe() {
  const roster = providerRoster()
  const providers = roster.map(({ provider }) => provider)
  const source = `const runtime = window.api.runtime
    const providers = ${JSON.stringify(providers)}
    const said = (work) => work.then((answer) => ({ answer }), (error) => ({ error: String(error) }))
    const readByProvider = async (ask) => Object.fromEntries(
      await Promise.all(providers.map(async (provider) => [provider, await said(ask(provider))]))
    )
    const [versions, setup, keys, auth] = await Promise.all([
      said(runtime.providerVersions()),
      said(runtime.providerSetup()),
      readByProvider((provider) => runtime.apiKeyStatus({ provider })),
      readByProvider((provider) => runtime.checkProviderAuth({ provider, profileId: 'brobot' })),
    ])
    return { versions, setup, keys, auth }`
  return { roster, source }
}
