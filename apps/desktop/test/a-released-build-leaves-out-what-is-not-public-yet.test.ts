import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { ConnectionView } from '../src/shared/connection-views'

beforeEach(() => vi.resetModules())
afterEach(() => vi.unstubAllGlobals())

/** The modules as a build with this flag loads them; `undefined` is a build with no flag. */
async function inABuild(released: boolean | undefined) {
  vi.stubGlobal('__BROCREW_RELEASE_BUILD__', released)
  const shared = await import('@brobot2/shared')
  const { TOOL_INPUT_ENUMS } = await import('../src/main/runtime/tool-families/catalog')
  const { AgentKnowledgeAndSettings } =
    await import('../src/main/runtime/host-split/agent-knowledge-and-settings')
  const { StartChoices } = await import('../src/main/runtime/host-split/start-choices')
  // The host's own two readers of the saved connections, for `list_profiles` and for a start.
  const deps = { door: { connections: { list: () => connections } } } as never
  const connectionsForAgents = () =>
    AgentKnowledgeAndSettings.prototype.connectionsForAgents.call({ deps } as never)
  const { EVERY_PROVIDER_NAME } = await import('../src/shared/provider-names')
  const { A_PROVIDER_FOLDER } = await import('../src/shared/runtime-ipc')
  const { createListProfilesTool } = await import('../src/main/runtime/tool-families/directory')
  const listProfiles = createListProfilesTool(
    {
      profilesVisibleTo: () => ({
        profiles: [],
        count: 0,
        usage: shared.providerRecord(() => []),
        windowsSeen: shared.providerRecord(() => []),
        readAt: 0,
      }),
    } as unknown as Parameters<typeof createListProfilesTool>[0],
    {} as never,
    'a-fictional-caller',
    connectionsForAgents,
    () => undefined,
  )
  return {
    ...shared,
    TOOL_INPUT_ENUMS,
    forAgents: connectionsForAgents().map((one) => one.id),
    forAStart: new StartChoices(() => deps, { connectionsForAgents } as never).connectionChoices(),
    EVERY_PROVIDER_NAME,
    A_PROVIDER_FOLDER,
    /** Everything `list_profiles` answers, as an agent reads it. */
    listed: JSON.stringify(await listProfiles.call({})),
  }
}

const saved = (id: string, provider: ConnectionView['provider']) =>
  ({ id, provider, name: id, status: { state: 'usable', expiresAt: null } }) as ConnectionView
const connections = [saved('oat', 'claude'), saved('rye', 'opencode')]

it('offers a person and an agent no OpenCode in a released build', async () => {
  const build = await inABuild(true)
  expect(build.OFFERED_PROVIDERS).toEqual(['claude', 'codex'])
  for (const debug of [false, true])
    expect(build.visibleProviderDescriptors(debug).map((one) => one.id)).not.toContain('opencode')
  for (const tool of ['create_agent:provider', 'give_work:provider'] as const)
    expect(build.TOOL_INPUT_ENUMS[tool].members).toEqual(['claude', 'codex'])
  expect(build.forAgents).toEqual(['oat'])
  expect(build.forAStart).toEqual(['oat (oat, Claude)'])
  expect(build.EVERY_PROVIDER_NAME).toBe('Claude and Codex')
  expect(build.A_PROVIDER_FOLDER).toBe("Claude's or Codex's own folder")
  expect(build.listed).toContain('Codex')
  expect(build.listed).not.toMatch(/opencode/i)
})

it('still reads what another build saved with OpenCode', async () => {
  const build = await inABuild(true)
  expect(build.SUPPORTED_PROVIDERS).toContain('opencode')
  expect(build.providerSchema.parse('opencode')).toBe('opencode')
  expect(build.providerDescriptor('opencode').displayName).toBe('OpenCode')
})

it.each([false, undefined])('offers OpenCode in any other build: %s', async (released) => {
  const build = await inABuild(released)
  expect(build.OFFERED_PROVIDERS).toEqual(build.SUPPORTED_PROVIDERS)
  expect(build.visibleProviderDescriptors(false).map((one) => one.id)).toContain('opencode')
  expect(build.TOOL_INPUT_ENUMS['give_work:provider'].members).toContain('opencode')
  expect(build.forAgents).toEqual(['oat', 'rye'])
  expect(build.forAStart).toHaveLength(2)
  expect(build.listed).toMatch(/OpenCode/)
})
