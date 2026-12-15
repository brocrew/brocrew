import { expect, it } from 'vitest'
import { runnerSource } from './upgrade-runner-source.mjs'

/**
 * A new conversation names its connection and its model, or the app refuses it. The upgrade run
 * drives both a beta and a candidate through `createSession`, so it starts every conversation
 * through one helper that names both, and nothing in its files calls `createSession` by hand.
 */
it('starts every conversation through the helper that names a connection and a model', () => {
  const source = runnerSource()
  const calls = source.match(/window\.api\.runtime\.createSession\(/g) ?? []
  expect(calls).toHaveLength(1)
  expect(source).toMatch(
    /createSession\(\$\{JSON\.stringify\(\{ provider, \.\.\.ON_THE_SAVED_KEY\[provider\], approvalMode: 'auto' \}\)\}\)/,
  )
})

it('names the saved-key connection of each provider, with a model', () => {
  const source = runnerSource()
  expect(source).toMatch(/codex: \{ connectionId: 'codex:api-key', model: SCRIPTED_MODEL \}/)
  expect(source).toMatch(/claude: \{ connectionId: 'claude:api-key', model: 'default' \}/)
})

it('sends the Codex config the same model the conversations name', () => {
  expect(runnerSource()).toContain('`model = ${JSON.stringify(SCRIPTED_MODEL)}`')
})
