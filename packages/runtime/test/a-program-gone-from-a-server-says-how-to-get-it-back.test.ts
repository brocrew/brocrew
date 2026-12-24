import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { RemoteLink } from '@brobot2/shared/remote-link'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { claudeAgentHostProvider } from '../src/claude'
import { codexAgentHostProvider } from '../src/codex'
import { startRefusalOf } from '../src/index'
import { createRemoteRuntime } from '../src/remote/runtime'
import { turnOperations } from '../src/remote/server'

let root: string
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'program-gone-'))
  vi.stubEnv('PATH', join(root, 'no-programs-here'))
})
afterEach(() => {
  vi.unstubAllEnvs()
  rmSync(root, { recursive: true, force: true })
})

const neverBuilt = () => {
  throw new Error('No runtime is built for a program that is gone.')
}

it.each([
  ['claude', 'Claude Code', () => claudeAgentHostProvider(root, neverBuilt)],
  ['codex', 'Codex', () => codexAgentHostProvider(root, root, neverBuilt)],
] as const)(
  'a conversation whose %s is gone from its server hears it in the app’s own words',
  async (provider, program, onTheServer) => {
    const toServer = new PassThrough()
    const toApp = new PassThrough()
    const app = new RemoteLink(toApp, toServer)
    const server = new RemoteLink(toServer, toApp)
    turnOperations({ runtimeFor: () => onTheServer().runtime() }).bind(server)
    try {
      const refused = await createRemoteRuntime(provider, app)
        .resume(
          { provider, sessionId: 'fictional-session', cwd: root, rotation: 0 },
          { providerHome: root },
        )
        .then(() => null, startRefusalOf)
      expect(refused).toMatchObject({
        said: `${program} isn’t on the server. Press Check again on its row in Settings → Providers.`,
        isOurWords: true,
      })
    } finally {
      app.close()
      server.close()
    }
  },
)
