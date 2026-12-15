import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { bundleLeafFrom, derivedFromSource } from '../lib/step-82-sources.mjs'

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
