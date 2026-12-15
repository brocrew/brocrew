import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  bundleLeafFrom,
  derivedFromSource,
  agentToolAsksFirstFrom,
} from '../lib/step-82-sources.mjs'

/**
 * Step 82 reads facts off the app's own source instead of restating them. A live run once
 * stopped at its first line because one of them had moved: these read the real source, so a move
 * fails here, not an hour into a live run.
 */
const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '../..')

describe('what step 82 reads off the app source', () => {
  const sources = derivedFromSource(REPO_ROOT)

  it('finds the two providers the matrix prices, in the registry’s order', () => {
    expect(sources.providers).toEqual(['claude', 'codex'])
  })

  it('finds the sentence a card with no describable grant says', () => {
    expect(sources.cannotDescribeGrant).toBe('Approval scope unavailable. You can decline.')
  })

  it('finds the result Codex gets for a declined agent tool, with the tool named in it', () => {
    expect(sources.declinedAgentToolOutput('interrupt_agent')).toBe(
      'the person using this app declined the interrupt_agent call, so nothing was done',
    )
  })

  it('finds the file each provider’s launch publishes its bundle to', () => {
    expect(sources.bundleLeaf).toEqual({
      claude: 'brobot-instructions.md',
      codex: 'AGENTS.override.md',
    })
  })

  it('finds which provider asks before an agent’s give_work and interrupt_agent run', () => {
    expect(sources.giveAsksFirst).toEqual({ claude: true, codex: false })
    expect(sources.interruptAsksFirst).toEqual({ claude: true, codex: false })
  })

  it('says which fact it could not find, and where it looked', () => {
    expect(() => derivedFromSource(join(REPO_ROOT, 'scripts'))).toThrow(/could not be derived/)
  })
})

describe('the bundle file is the exported instructions object’s own bundleLeaf', () => {
  const layout = "export const OVERRIDE = 'AGENTS.override.md'\n"
  const withImport = `import { OVERRIDE } from './layout.mjs'\n`

  it('reads a literal, and a constant bound to the layout that declares it', () => {
    expect(bundleLeafFrom("export const instructions = { bundleLeaf: 'a.md' }", '')).toBe('a.md')
    expect(
      bundleLeafFrom(`${withImport}export const instructions = { bundleLeaf: OVERRIDE }`, layout),
    ).toBe('AGENTS.override.md')
  })

  it('ignores a comment and an unrelated object that also say bundleLeaf', () => {
    const source = [
      "// bundleLeaf: 'comment.md'",
      "const other = { bundleLeaf: 'other.md' }",
      "export const instructions = { read: 1, bundleLeaf: 'real.md' }",
    ].join('\n')
    expect(bundleLeafFrom(source, '')).toBe('real.md')
  })

  it('ignores a comment and a private constant that spell the layout’s name', () => {
    const tricked = `// export const OVERRIDE = 'comment.md'\nconst OVERRIDE = 'private.md'\n${layout}`
    expect(
      bundleLeafFrom(`${withImport}export const instructions = { bundleLeaf: OVERRIDE }`, tricked),
    ).toBe('AGENTS.override.md')
  })

  it('refuses a constant that is not imported from the layout, or that the layout does not export', () => {
    expect(() =>
      bundleLeafFrom('export const instructions = { bundleLeaf: OVERRIDE }', layout),
    ).toThrow(/could not be derived/)
    expect(() =>
      bundleLeafFrom(
        `import { OVERRIDE } from './elsewhere'\nexport const instructions = { bundleLeaf: OVERRIDE }`,
        layout,
      ),
    ).toThrow(/could not be derived/)
    expect(() =>
      bundleLeafFrom(
        `${withImport}export const instructions = { bundleLeaf: OVERRIDE }`,
        "const OVERRIDE = 'x.md'",
      ),
    ).toThrow(/could not be derived/)
  })

  it('refuses source with no exported instructions object or no bundleLeaf in it', () => {
    expect(() => bundleLeafFrom("const instructions = { bundleLeaf: 'a.md' }", '')).toThrow(
      /could not be derived/,
    )
    expect(() => bundleLeafFrom('export const instructions = { read: 1 }', '')).toThrow(
      /could not be derived/,
    )
  })
})

describe('which provider asks before an agent tool runs', () => {
  const launch = (rails, name = 'give_work') =>
    `export const tool = { name: '${name}', beyondItsRails: '${rails}' }\n` +
    "export const other = { name: 'message_agent', beyondItsRails: 'nothing-its-rails-do-not-cover' }"
  const NAMESPACE = '(call.namespace === null || call.namespace === context.tools?.server)'
  const listOf = (alternatives) => `const appCoordination = ${NAMESPACE} && (${alternatives})`
  const codex = (gate) => listOf(`call.tool === '${gate}' || call.tool === 'stop'`)
  const OUTSIDE = 'it-starts-something-outside-this-app'

  it('asks on Claude when the give’s rails do not cover it, and not when they do', () => {
    expect(agentToolAsksFirstFrom('give_work', launch(OUTSIDE), codex('x')).claude).toBe(true)
    expect(
      agentToolAsksFirstFrom('give_work', launch('nothing-its-rails-do-not-cover'), codex('x'))
        .claude,
    ).toBe(false)
  })

  it('does not ask on Codex while its app handlers gate the give, and asks once they do not', () => {
    expect(agentToolAsksFirstFrom('give_work', launch(OUTSIDE), codex('give_work')).codex).toBe(
      false,
    )
    expect(agentToolAsksFirstFrom('give_work', launch(OUTSIDE), codex('other_tool')).codex).toBe(
      true,
    )
  })

  it('ignores a comment, and reads only the tool’s own rails', () => {
    const commented = "// call.tool === 'give_work'\n" + codex('other_tool')
    expect(agentToolAsksFirstFrom('give_work', launch(OUTSIDE), commented).codex).toBe(true)
    const other = "export const other = { name: 'message_agent', beyondItsRails: 'x' }"
    expect(() => agentToolAsksFirstFrom('give_work', other, codex('x'))).toThrow(
      /could not be derived/,
    )
  })

  it('reads each tool by its own name: a give and an interrupt are listed separately', () => {
    const list = listOf("call.tool === 'give_work'")
    expect(agentToolAsksFirstFrom('give_work', launch(OUTSIDE, 'give_work'), list).codex).toBe(
      false,
    )
    expect(
      agentToolAsksFirstFrom('interrupt_agent', launch(OUTSIDE, 'interrupt_agent'), list).codex,
    ).toBe(true)
    expect(() =>
      agentToolAsksFirstFrom('interrupt_agent', launch(OUTSIDE, 'give_work'), list),
    ).toThrow(/could not be derived/)
  })

  it('stops on a list shape it does not know, instead of counting a test inside it', () => {
    const shapes = [
      "const appCoordination = !(call.tool === 'give_work')",
      "const appCoordination = (call.tool !== 'give_work')",
      "const appCoordination = flag ? call.tool === 'give_work' : false",
      "const appCoordination = isListed(call.tool === 'give_work')",
      // No namespace check, or one on another object.
      "const appCoordination = (call.tool === 'give_work')",
      "const appCoordination = (other.namespace === null || other.namespace === 1) && (call.tool === 'give_work')",
      // A namespace check that is not null-or-this-server.
      "const appCoordination = (call.namespace === 'foreign') && (call.tool === 'give_work')",
      "const appCoordination = (call.namespace === null) && (call.tool === 'give_work')",
      "const appCoordination = (call.namespace === null || call.namespace === 'x') && (call.tool === 'give_work')",
      // A negation, another object's tool, or an extra condition on the tool being read.
      `const appCoordination = ${NAMESPACE} && !(call.tool === 'give_work')`,
      listOf("call.tool !== 'give_work'"),
      listOf("other.tool === 'give_work'"),
      listOf("call.tool === 'give_work' && call.tool === 'stop'"),
      listOf("call.tool === 'give_work' && flag === true"),
    ]
    for (const shape of shapes) {
      expect(() => agentToolAsksFirstFrom('give_work', launch(OUTSIDE), shape), shape).toThrow(
        /could not be derived/,
      )
    }
  })

  it('reads today’s list: a namespace check, then alternatives, one of them with its own condition', () => {
    const real = listOf(
      "call.tool === 'give_work' || call.tool === 'interrupt_agent' || (call.tool === 'message_agent' && readField(call.arguments, 'interrupt') === true)",
    )
    expect(agentToolAsksFirstFrom('give_work', launch(OUTSIDE), real).codex).toBe(false)
    expect(
      agentToolAsksFirstFrom('interrupt_agent', launch(OUTSIDE, 'interrupt_agent'), real).codex,
    ).toBe(false)
    // A tool listed only with a condition of its own is not a standalone alternative: stop.
    const conditioned = listOf("call.tool === 'stop' || (call.tool === 'give_work' && ok === true)")
    expect(() => agentToolAsksFirstFrom('give_work', launch(OUTSIDE), conditioned)).toThrow(
      /could not be derived/,
    )
  })

  it('refuses source with no coordination list', () => {
    expect(() => agentToolAsksFirstFrom('give_work', launch(OUTSIDE), 'const nothing = 1')).toThrow(
      /could not be derived/,
    )
  })
})
