import { fileURLToPath } from 'node:url'
import { ESLint } from 'eslint'
import { expect, it } from 'vitest'

/**
 * The window's UI reaches the app only through its bridge adapter in `client-provider/`. The lint
 * rule reports `window.api` anywhere else in the renderer, so the adapter stays the one way out.
 */

const ROOT = fileURLToPath(new URL('../..', import.meta.url))
const RENDERER = 'apps/desktop/src/renderer/src'

const BREACH = `export const version = () => window.api.appVersion()
export const reading = window['api']
const { api } = window
export const kept = api
`

const reportedIn = async (file) => {
  const eslint = new ESLint({ cwd: ROOT })
  const [result] = await eslint.lintText(BREACH, { filePath: `${ROOT}${RENDERER}/${file}` })
  return result.messages
    .filter((message) => message.ruleId === 'no-restricted-properties')
    .map((message) => message.line)
}

it('reports every way window.api is reached outside the bridge adapter', async () => {
  expect(await reportedIn('lib/a-made-up-reader.ts')).toEqual([1, 2, 3])
}, 60_000)

it('leaves the bridge adapter free to use window.api', async () => {
  expect(await reportedIn('client-provider/a-made-up-adapter.ts')).toEqual([])
}, 60_000)
