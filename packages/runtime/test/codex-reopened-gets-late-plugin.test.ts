import { route, readinessHomes, tick, Wire } from './fixtures/plugin-readiness'
import { expect, it } from 'vitest'
import { CodexRuntime } from '../src/codex/runtime-parts/codex-runtime-class'
import {
  withManagedPluginAttachments,
  type ManagedPluginAttachment,
} from '../src/managed-plugin-session'

const { home, handles } = readinessHomes()

it.each(['started', 'reopened after a restart'] as const)(
  'a Codex conversation %s while one plugin is still starting has both plugins on its next turn',
  async (opening) => {
    const location = home()
    const wires: Wire[] = []
    const runtime = new CodexRuntime(() => {
      const wire = new Wire(location)
      wire.discovery = async (params) => ({
        data: [
          {
            name: (params as { serverName: string }).serverName,
            runtimeStatus: 'connected',
            toolsError: null,
            tools: { echo: {} },
          },
        ],
      })
      wires.push(wire)
      return wire
    })
    const fern = { ...route, pluginId: 'fern' }
    const aster = {
      name: 'plugin-aster',
      url: 'http://127.0.0.1:8124/mcp',
      capability: 'b'.repeat(64),
      pluginId: 'aster',
    }
    let reply: ManagedPluginAttachment = {
      revision: 'fern',
      servers: [fern],
      plugins: { pending: ['aster'], none: [], unknown: false },
    }
    const wrapped = withManagedPluginAttachments(runtime, {
      read: async () => reply,
      close: async () => {},
    })
    const handle =
      opening === 'started'
        ? await wrapped.start(location)
        : await wrapped.resume(
            { provider: 'codex', sessionId: 'fictional-thread', cwd: location.cwd, rotation: 0 },
            { providerHome: location.providerHome },
          )
    handles.push(handle)
    reply = {
      revision: 'both',
      servers: [aster, fern],
      plugins: { pending: [], none: [], unknown: false },
    }
    await handle.send('fictional words once both plugins run')
    await tick()
    const turned = wires.filter((wire) => wire.catalogsAtTurns.length > 0)
    expect(turned).toHaveLength(1)
    const opened = turned[0]!.requests.find(
      (one) => one.method === 'thread/resume' || one.method === 'thread/start',
    )
    const configured = (opened?.params as { config?: { mcp_servers?: object } }).config
    expect(Object.keys(configured?.mcp_servers ?? {})).toEqual(
      expect.arrayContaining(['plugin-aster', 'plugin-fern']),
    )
  },
)
