import { join } from 'node:path'
import { expect, it } from 'vitest'
import { agentHostLinkOver } from '../src/main/remote-server/link'

it('says what is missing when this build carries no agent host, and asks no server', async () => {
  const link = agentHostLinkOver(join('/fictional', 'no-such-folder', 'server.mjs'))
  expect(await link.check({ host: 'build-box', connection: 'one', provider: 'codex' })).toEqual({
    state: 'cannot-connect',
    reason: 'This build has no agent host to install.',
  })
})
