import { afterEach, describe, expect, it, vi } from 'vitest'
import { allProviderCapabilities } from '../../../packages/runtime/src/capabilities'
import { askMeans, askMeansByDefault } from '../src/renderer/src/lib/approval-mode'

const MAC = 'MacIntel'
const WINDOWS = 'Win32'
const FIRST = 'Asks before acting.'
const WHEN_NEEDED = 'Asks when needed.'
const OUTSIDE = 'Edits this folder without asking. Asks before most other changes.'

afterEach(() => vi.unstubAllGlobals())

describe('what Ask is said to do', () => {
  it.each([
    ['codex', MAC, false, OUTSIDE],
    ['codex', WINDOWS, false, `${WHEN_NEEDED} May edit files or run commands without asking.`],
    ['codex', MAC, true, OUTSIDE],
    ['codex', WINDOWS, true, OUTSIDE],
    ['claude', MAC, false, FIRST],
    ['claude', WINDOWS, false, FIRST],
    ['claude', WINDOWS, true, FIRST],
    ['opencode', MAC, false, FIRST],
  ] as const)('%s on %s (server: %s): %s', (provider, platform, onServer, said) => {
    vi.stubGlobal('navigator', { platform })
    expect(askMeans(allProviderCapabilities()[provider].approvals, onServer)).toBe(said)
  })

  it.each([MAC, WINDOWS])('names the exception for the default, on %s too', (platform) => {
    vi.stubGlobal('navigator', { platform })
    const said = `${WHEN_NEEDED} On a Mac or a Linux server, Codex edits files and runs most commands in the conversation's folder without asking. Codex may do this on Windows too.`
    const names: Record<string, string> = { claude: 'Claude', codex: 'Codex', opencode: 'OpenCode' }
    expect(askMeansByDefault(allProviderCapabilities(), (provider) => names[provider])).toBe(said)
    expect(askMeansByDefault(null, (provider) => names[provider])).toBe(FIRST)
  })

  it('promises no quiet change before the provider has said what it does', () => {
    vi.stubGlobal('navigator', { platform: MAC })
    expect(askMeans(undefined, false)).toBe(FIRST)
  })
})
