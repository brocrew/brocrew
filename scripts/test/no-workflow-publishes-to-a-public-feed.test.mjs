import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/**
 * ⛔ Nothing goes public without the owner's explicit yes, given in person. So no active workflow
 * may write a release anywhere but its own repository: not through `gh release`, not through
 * GitHub's API or a release action, and not through electron-builder.
 */

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const WORKFLOWS = join(ROOT, '.github', 'workflows')
const workflows = readdirSync(WORKFLOWS)
  .filter((name) => /\.ya?ml$/.test(name))
  .map((name) => ({ name, text: readFileSync(join(WORKFLOWS, name), 'utf8') }))
const lines = workflows.flatMap(({ name, text }) =>
  text.split('\n').map((line, at) => ({ where: `${name}:${String(at + 1)}`, name, line })),
)

describe('⛔ no active workflow can publish to a public feed', () => {
  it('the walk finds the workflows that write releases', () => {
    expect(workflows.map((one) => one.name)).toEqual(
      expect.arrayContaining(['release.yml', 'windows.yml', 'macos.yml']),
    )
  })

  it('every gh release that writes names this repository, and release.yml’s is held to it', () => {
    const writes = lines.filter(({ line }) =>
      /\bgh release (create|upload|edit|delete)\b/.test(line),
    )
    expect(writes.length).toBeGreaterThan(0)
    const elsewhere = writes.filter(
      ({ name, line }) =>
        !line.includes('--repo "$GITHUB_REPOSITORY"') &&
        !(name === 'release.yml' && line.includes('--repo "$REPO"')),
    )
    expect(elsewhere.map((one) => `${one.where}: ${one.line.trim()}`)).toEqual([])
    // ⚑ release.yml's `$REPO` is its plan's repository, which it refuses unless it is this one.
    const release = workflows.find((one) => one.name === 'release.yml')?.text ?? ''
    expect(release).toContain('if [ "$RELEASE_REPO" != "$GITHUB_REPOSITORY" ]; then')
    expect(release).toContain('REPO: ${{ needs.plan.outputs.repo }}')
  })

  it('nothing else writes a release: no release action, no writing API call, no publishing build', () => {
    const others = lines.filter(
      ({ line }) =>
        /action-gh-release|actions\/create-release|upload-release-asset/.test(line) ||
        (/\bgh api\b/.test(line) &&
          /releases/.test(line) &&
          /(\s-X\s|--method|\s-f\s|\s-F\s|--field|--raw-field|--input)/.test(line)) ||
        (/electron-builder/.test(line) && /--publish\s+(?!never\b)/.test(line)),
    )
    expect(others.map((one) => `${one.where}: ${one.line.trim()}`)).toEqual([])
  })
})
