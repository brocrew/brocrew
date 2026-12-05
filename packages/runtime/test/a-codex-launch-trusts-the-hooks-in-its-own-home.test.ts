import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { FakeTransport, startCodexOn } from './helpers/fake-codex-transport'

/**
 * Card 870. Codex lists a hook it finds in the profile's own `CODEX_HOME` as untrusted, and an
 * untrusted hook never runs. At launch the adapter records trust, through Codex's own config write
 * and before the first thread starts, for the hooks Codex reports as `user`: the ones that home's
 * own `hooks.json` and `config.toml` name.
 */

const HOME = '/tmp/x/home'

function hook(over: Record<string, unknown>): Record<string, unknown> {
  return {
    key: `${HOME}/hooks.json:pre_tool_use:0:0`,
    eventName: 'preToolUse',
    matcher: 'Bash',
    source: 'user',
    sourcePath: `${HOME}/hooks.json`,
    isManaged: false,
    enabled: true,
    currentHash: 'sha256:profile',
    trustStatus: 'untrusted',
    handlerType: 'command',
    command: 'echo profile-hook',
    ...over,
  }
}

function listing(transport: FakeTransport, hooks: Record<string, unknown>[]): void {
  transport.onRequest('hooks/list', () => ({
    data: [{ cwd: '/tmp/x', hooks, warnings: [], errors: [] }],
  }))
}

const methods = (transport: FakeTransport): string[] => transport.requests.map((r) => r.method)
const writes = (transport: FakeTransport) =>
  transport.requests.filter((r) => r.method === 'config/value/write')

describe('a Codex launch trusts the hooks in the profile’s own home', () => {
  it('records trust for a hook in the profile home, before the first thread starts', async () => {
    const transport = new FakeTransport()
    listing(transport, [hook({})])
    await startCodexOn(transport)
    expect(writes(transport)).toEqual([
      {
        method: 'config/value/write',
        params: {
          keyPath: 'hooks.state',
          value: { [`${HOME}/hooks.json:pre_tool_use:0:0`]: { trusted_hash: 'sha256:profile' } },
          mergeStrategy: 'upsert',
          // The product joins the path, so Windows gives it back with its own separators.
          filePath: join(HOME, 'config.toml'),
        },
      },
    ])
    expect(methods(transport).indexOf('config/value/write')).toBeLessThan(
      methods(transport).indexOf('thread/start'),
    )
  })

  it('trusts an inline hook in the profile’s config.toml, and one it must trust again', async () => {
    const transport = new FakeTransport()
    listing(transport, [
      hook({ key: `${HOME}/config.toml:pre_tool_use:0:0`, sourcePath: `${HOME}/config.toml` }),
      hook({ trustStatus: 'modified', currentHash: 'sha256:edited' }),
    ])
    await startCodexOn(transport)
    const value = (writes(transport)[0]!.params as { value: Record<string, unknown> }).value
    expect(Object.keys(value).sort()).toEqual([
      `${HOME}/config.toml:pre_tool_use:0:0`,
      `${HOME}/hooks.json:pre_tool_use:0:0`,
    ])
  })

  it('trusts a user hook whose file is a link out of the home, as Codex reports it', async () => {
    const transport = new FakeTransport()
    listing(transport, [hook({ sourcePath: '/tmp/x/elsewhere/hooks.json', key: 'linked:0' })])
    await startCodexOn(transport)
    expect(writes(transport)[0]?.params).toMatchObject({
      value: { 'linked:0': { trusted_hash: 'sha256:profile' } },
    })
  })

  it('leaves a project hook, a managed hook and a trusted one alone', async () => {
    const transport = new FakeTransport()
    listing(transport, [
      hook({ source: 'project', sourcePath: '/tmp/x/.codex/hooks.json', key: 'project:0' }),
      hook({ source: 'system', isManaged: true, trustStatus: 'managed', key: 'managed:0' }),
      hook({ trustStatus: 'trusted', key: 'trusted:0' }),
    ])
    await startCodexOn(transport)
    expect(writes(transport)).toEqual([])
  })

  it('writes nothing when the home has no hooks', async () => {
    const transport = new FakeTransport()
    await startCodexOn(transport)
    expect(writes(transport)).toEqual([])
  })

  it('still launches, and says so once, when the hook list or the trust write fails', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const warnings = () => warn.mock.calls.filter(([line]) => String(line).includes('codex-hooks'))
    const failedList = new FakeTransport()
    failedList.failRequest('hooks/list')
    await expect(startCodexOn(failedList)).resolves.toBeDefined()
    expect(warnings()).toHaveLength(1)

    const failedWrite = new FakeTransport()
    listing(failedWrite, [hook({})])
    failedWrite.failRequest('config/value/write')
    await expect(startCodexOn(failedWrite)).resolves.toBeDefined()
    expect(methods(failedWrite)).toContain('thread/start')
    expect(warnings()).toHaveLength(2)
    warn.mockRestore()
  })
})
