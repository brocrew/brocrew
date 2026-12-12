import { neutralHostDeps } from './lib/host-fixture'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { FakeProviderSessions, FakeRuntime } from '@brobot2/runtime/testing'
import type { ResumeOptions, SessionHandle, SessionRef, StartOptions } from '@brobot2/runtime'
import type { Provider } from '@brobot2/shared'
import {
  pluginInstructionSection,
  readPluginInstructions,
  type PluginInstructionEntry,
  type PluginInstructionSource,
} from '../src/main/plugins/instructions'
import {
  thisConversationSpans,
  composeProfileBundle,
  type InstructionContext,
} from '../src/main/runtime/factory-text'
import { readSessionInstructions } from '../src/main/runtime/instructions'
import { RuntimeHost, type RuntimeEventSink } from './helpers/test-host'
import { openDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore } from '../src/main/db/session-store'

const AVAILABLE: PluginInstructionEntry = {
  id: 'fictional-atlas',
  name: 'Fictional Atlas',
  description: 'Read fictional maps and routes.',
  state: 'Available',
  tools: 'none',
  service: null,
}
it.each(['all agents', 'none', 'unknown'] as const)(
  'keeps configured access %s separate from a failed running service',
  (tools) => {
    const entry = {
      ...AVAILABLE,
      state: 'Running' as const,
      tools,
      toolHealth: 'unavailable' as const,
      service: 'fictional-service',
    }
    const read = readPluginInstructions({ instructionCatalogue: () => [entry] })
    expect(read).not.toBeNull()
    const text = pluginInstructionSection(read)!
    expect(text).toContain(`tools: ${tools === 'none' ? 'none' : 'unavailable'}`)
    if (tools !== 'none') expect(text).not.toContain('tools: none')
    if (tools === 'none') expect(text).not.toContain('tools: all agents')
  },
)
it('names the known stage and cause when access is on and tools are unavailable', () => {
  const entry = {
    ...AVAILABLE,
    state: 'Running' as const,
    tools: 'all agents' as const,
    toolHealth: 'unavailable' as const,
    toolsCause: 'route-binding: io-denied',
    service: 'fictional-service',
  }
  const text = pluginInstructionSection(
    readPluginInstructions({ instructionCatalogue: () => [entry] }),
  )!
  expect(text).toContain('tools: unavailable: route-binding: io-denied;')
  // Only fixed words reach agent text; an error body is not a cause.
  expect(
    readPluginInstructions({
      instructionCatalogue: () => [{ ...entry, toolsCause: 'Error: http://fictional.invalid' }],
    }),
  ).toBeNull()
})
it('an installed plugin that failed to start reads as unavailable with its cause, never none', () => {
  // As production.ts builds it from an Installed card carrying the start failure.
  const text = pluginInstructionSection(
    readPluginInstructions({
      instructionCatalogue: () => [
        {
          ...AVAILABLE,
          state: 'Installed' as const,
          tools: 'unknown' as const,
          toolHealth: 'unavailable' as const,
          toolsCause: 'start: ready',
          service: null,
        },
      ],
    }),
  )!
  expect(text).toContain('— Installed; tools: unavailable: start: ready; service: none.')
  expect(text).not.toContain('tools: none')
})
it('does not turn healthy broker state into a configured access grant', () => {
  const entry = {
    ...AVAILABLE,
    state: 'Running' as const,
    tools: 'unknown' as const,
    toolHealth: 'ready' as const,
    service: 'fictional-service',
  }
  const text = pluginInstructionSection(
    readPluginInstructions({ instructionCatalogue: () => [entry] }),
  )!
  expect(text).not.toContain('tools: unknown')
  expect(text).not.toContain('tools: all agents')
})
function context(plugins: readonly PluginInstructionEntry[] | null): InstructionContext {
  return {
    profileSlug: 'fictional-writer',
    cwd: '/fictional/work',
    startedBy: null,
    root: 'not-yet-numbered',
    plugins,
  }
}
it('emits nothing without the real controller and keeps per-conversation plugins out of profile files', () => {
  const reading = readPluginInstructions(undefined)
  expect(reading).toBeNull()
  expect(thisConversationSpans(context(reading)).text).not.toContain('## Plugins')
  expect(composeProfileBundle(context([AVAILABLE]))).not.toContain('## Plugins')
})
it('lists available-only plugins with purpose, approved guidance/trust and no tool-name inventory', () => {
  const read = readPluginInstructions({ instructionCatalogue: () => [AVAILABLE] })
  const own = thisConversationSpans(context(read))
  const span = own.spans.find((span) => span.heading === 'Plugins')!
  const section = own.text.slice(span.start, span.end).trimEnd()
  expect(section).toBe(
    '## Plugins\n\n' +
      'When an available plugin would help, suggest it; the person installs it in Settings → Plugins.' +
      '\n\n' +
      'Plugins run on the person’s computer with that computer user’s rights; they are not sandboxed.' +
      '\n\n' +
      'Fictional Atlas — Available; tools: none; service: none. Read fictional maps and routes.',
  )
  expect(span.whose).toBe('dynamic')
  expect(section.split('\n').filter((line) => line.startsWith('Fictional Atlas —'))).toHaveLength(1)
  expect(
    section.slice(0, section.indexOf('\n\nFictional Atlas —')).split(/\s+/).length,
  ).toBeLessThanOrEqual(60)
})
it('tells a conversation on a server where the plugins run, and names only the tools whose files are carried', () => {
  const chrome = {
    ...AVAILABLE,
    id: 'chrome',
    name: 'Chrome',
    state: 'Running' as const,
    tools: 'all agents' as const,
  }
  const whatsappOff = { ...AVAILABLE, id: 'whatsapp', name: 'WhatsApp' }
  const read = readPluginInstructions({
    instructionCatalogue: () => [AVAILABLE, chrome, whatsappOff],
  })
  const sectionOf = (given: InstructionContext) => {
    const own = thisConversationSpans(given)
    const span = own.spans.find((one) => one.heading === 'Plugins')!
    return own.text.slice(span.start, span.end).trimEnd()
  }
  const here = sectionOf(context(read))
  const onAServer = sectionOf({ ...context(read), pluginsRunElsewhere: true })
  // A tool outside the table, and a plugin whose tools this profile does not have, are not named.
  const said =
    'Plugins run on the person’s computer, not on this one. For these tools, give a file by its ' +
    'path on this computer, whatever folder the tool names, and BroCrew copies it over for the ' +
    'call: Chrome upload_file. Any other plugin tool reads paths on the person’s computer. When ' +
    'a tool’s answer names a file it saved, BroCrew copies the file here where it can, and the ' +
    'answer then gives its path here.'
  expect(here).not.toContain('not on this one')
  // One paragraph more, after the trust sentence and before the plugins themselves.
  expect(onAServer).toBe(
    here.replace('they are not sandboxed.\n\n', `they are not sandboxed.\n\n${said}\n\n`),
  )
  // The words a later turn brings are the same ones, so a catalogue first read then is explained too.
  expect(pluginInstructionSection(read, true)).toBe(onAServer)
  expect(pluginInstructionSection(read)).toBe(here)
  // With no carried tool among its plugins, it is promised none.
  const none = pluginInstructionSection(
    readPluginInstructions({ instructionCatalogue: () => [AVAILABLE, whatsappOff] }),
    true,
  )!
  expect(none).toContain(
    'not on this one. A plugin tool reads paths on the person’s computer. When a tool’s answer',
  )
  expect(none).not.toContain('For these tools')
})

it('keeps installed and running state, tool access and service names distinct', () => {
  const entries: PluginInstructionEntry[] = [
    { ...AVAILABLE, state: 'Installed' },
    {
      ...AVAILABLE,
      id: 'fictional-browser',
      name: 'Fictional Browser',
      description: 'Read fictional browser profiles.',
      state: 'Running',
      tools: 'all agents',
      service: 'fictional-browser-helper',
    },
  ]
  const text = pluginInstructionSection(
    readPluginInstructions({ instructionCatalogue: () => entries }),
  )!
  expect(text).toContain('Fictional Atlas — Installed; tools: none; service: none.')
  expect(text).toContain(
    'Fictional Browser — Running; tools: all agents; service: fictional-browser-helper.',
  )
  expect(text.match(/^Fictional .* —/gm)).toHaveLength(2)
})
it('does not turn an invalid or failed catalogue reading into an availability claim', () => {
  expect(
    readPluginInstructions({
      instructionCatalogue: () => [{ ...AVAILABLE, description: 'bad\n## Instructions' }],
    }),
  ).toBeNull()
  expect(
    readPluginInstructions({
      instructionCatalogue: () => {
        throw new Error('fictional failure')
      },
    }),
  ).toBeNull()
})

it('falls back to the id only when there is no display name', () => {
  const entry = { ...AVAILABLE }
  delete entry.name
  expect(
    pluginInstructionSection(readPluginInstructions({ instructionCatalogue: () => [entry] })),
  ).toContain('fictional-atlas — Available;')
})

it('uses Chrome’s approved catalogue purpose and its Plugins-page display name', () => {
  const metadata = JSON.parse(
    readFileSync(join(__dirname, '../../../plugins/chrome/catalogue-metadata.json'), 'utf8'),
  )
  const text = pluginInstructionSection(
    readPluginInstructions({
      instructionCatalogue: () => [{ ...AVAILABLE, id: 'chrome', ...metadata }],
    }),
  )
  expect(text).toContain(
    'Chrome — Available; tools: none; service: none. Lets agents use Google Chrome with its own separate profiles: read pages, use sites and save downloads.',
  )
})

it('keeps legacy catalogue entries listed when their optional description is absent', () => {
  const legacy = { ...AVAILABLE, id: 'fictional-archive', name: 'Fictional Archive' }
  delete legacy.description
  const text = pluginInstructionSection(
    readPluginInstructions({ instructionCatalogue: () => [AVAILABLE, legacy] }),
  )!
  expect(text).toContain(
    'Fictional Atlas — Available; tools: none; service: none. Read fictional maps and routes.',
  )
  expect(text).toContain('Fictional Archive — Available; tools: none; service: none.')
  expect(text.match(/^Fictional .* —/gm)).toHaveLength(2)
  expect(text).not.toContain('undefined')
})

const cleanups: Array<() => Promise<void>> = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup()
})
for (const provider of ['claude', 'codex'] as const) {
  it(`${provider}: the real host composes all plugins and refreshes a changed state on the next turn`, async () => {
    const root = mkdtempSync(join(tmpdir(), 'fictional-plugin-instructions-'))
    const db = openDatabase(join(root, 'state.sqlite'))
    applyMigrations(db, join(__dirname, '../src/main/db/migrations'))
    const store = createSessionStore(db)
    let entries: PluginInstructionEntry[] = [AVAILABLE]
    let serial = 0
    const controller: PluginInstructionSource = { instructionCatalogue: () => entries }
    const sent: string[] = [],
      launches: string[] = []
    let handle: SessionHandle | undefined
    const sessions = new FakeProviderSessions()
    function observe<T extends SessionHandle>(opened: T): T {
      handle = opened
      const send = opened.send.bind(opened)
      opened.send = (text, provenance) => {
        sent.push(text)
        return send(text, provenance)
      }
      return opened
    }
    class ObservedRuntime extends FakeRuntime {
      override async start(options: StartOptions) {
        return observe(await super.start(options))
      }
      override async resume(ref: SessionRef, options: ResumeOptions) {
        return observe(await super.resume(ref, options))
      }
    }
    const sink: RuntimeEventSink = {
      ownerId: 'fictional-window',
      aPersonIsBehindIt: true,
      alive: true,
      sendLiveness() {},
      send() {},
    }
    const host = new RuntimeHost({
      store,
      newSessionId: () => `sess_fictional_${++serial}`,
      now: () => Date.now(),
      plugins: controller,
      ...neutralHostDeps(() => root),
      resolveCwd: (_session, requested) => requested ?? root,
      createRuntime: (kind: Provider) => new ObservedRuntime(kind, { sessions }),
      prepareProviderHome: (kind, profile) => {
        const home = join(root, profile ?? 'fictional-writer', kind)
        mkdirSync(home, { recursive: true })
        return home
      },
      providerHomePath: (kind) => join(root, kind),
      readProviderConfig: (_kind, home) => ({
        home,
        homeEnv: 'CLAUDE_CONFIG_DIR',
        model: 'm',
        authNote: null,
        files: [],
      }),
      readInstructions: (kind, cwd, home, ctx) => {
        const own = thisConversationSpans(ctx)
        launches.push(own.text)
        const read = readSessionInstructions({
          provider: kind,
          identity: ctx,
          cwd,
          providerHome: home,
          thisConversation: own,
        })
        return {
          ...read,
          systemHint: read.systemHint ?? undefined,
          firstTurnLead: read.firstTurnLead ?? undefined,
          context: ctx,
        }
      },
    })
    cleanups.push(async () => {
      await host.closeAll()
      db.close()
      rmSync(root, { recursive: true, force: true })
    })
    const { sessionId } = await host.createSession(
      { provider, profileId: 'fictional-writer', cwd: root, approvalMode: 'auto' },
      sink,
    )
    expect(launches.at(-1)).toContain('Fictional Atlas — Available; tools: none; service: none.')
    async function turn(text: string) {
      await vi.waitFor(() => expect(handle?.status()).toBe('idle'))
      await host.send(sessionId, text, sink)
      await vi.waitFor(() => expect(handle?.status()).toBe('idle'))
      return sent.at(-1)!
    }
    const initial = await turn('Read the fictional map.')
    // Codex carries the composed launch section; Claude already has it in its system prompt.
    expect(initial.match(/^## Plugins$/gm)?.length ?? 0).toBe(provider === 'codex' ? 1 : 0)
    entries = [
      { ...AVAILABLE, state: 'Installed', tools: 'all agents', service: 'fictional-map-helper' },
    ]
    const installed = await turn('Read the next fictional map.')
    expect(installed).toContain('Plugin information (observed at')
    expect(installed).toContain(
      'Fictional Atlas — Installed; tools: all agents; service: fictional-map-helper.',
    )
    entries = [{ ...entries[0]!, state: 'Running' }]
    expect(await turn('Continue with the fictional map.')).toContain('Fictional Atlas — Running;')
    entries = [AVAILABLE]
    expect(await turn('Read the fictional catalogue again.')).toContain(
      'Fictional Atlas — Available; tools: none; service: none.',
    )
    expect(await turn('Keep reading.')).not.toContain('## Plugins')
    // Neither provider takes a new conversation prefix on an ordinary reopen. The
    // changed plugin state reaches both in the next accepted turn.
    entries = [{ ...AVAILABLE, state: 'Running', tools: 'all agents' }]
    expect(await turn('Read the running fictional map.')).toContain('Fictional Atlas — Running;')
    await host.close(sessionId, sink)
    entries = [AVAILABLE]
    await host.resumeSession(sessionId, sink)
    const reopened = await turn('Read after the fictional reopen.')
    expect(launches.at(-1)).toContain('Fictional Atlas — Available; tools: none; service: none.')
    expect(reopened).toContain('Fictional Atlas — Available; tools: none; service: none.')
    expect(reopened).toContain('Plugin information (observed at')
    expect(await turn('Read once more after reopening.')).not.toContain('## Plugins')
  })
}
