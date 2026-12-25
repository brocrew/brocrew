import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Options, SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ClaudeRuntime } from '../src/claude/claude-runtime'
import { CLAUDE_CONFIG_LAYOUT } from '../src/claude/configuration'
import { AsyncQueue } from '../src/internal/async-queue'
import type { ProviderRuntimeContext } from '../src/runtime'

const PROFILE_HOOKS = {
  PreToolUse: [{ matcher: 'Read', hooks: [{ type: 'command', command: 'echo profile-read' }] }],
}
const LOCAL_HOOKS = {
  PreToolUse: [{ matcher: 'Read', hooks: [{ type: 'command', command: 'echo local-read' }] }],
}
const PROFILE_RULES = {
  allow: ['Read(/profile-allowed.txt)'],
  deny: ['Read(/profile-denied.txt)'],
  ask: ['Edit(/profile-ask.txt)'],
}
const LOCAL_RULES = {
  allow: ['Read(/local-allowed.txt)'],
  deny: ['Read(/local-denied.txt)'],
  ask: ['Edit(/local-ask.txt)'],
}

type Launch = 'start' | 'resume' | 'model list'

let root: string
let managedRoot: string
let cwd: string
let providerHome: string

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'claude-profile-hooks-'))
  managedRoot = join(root, 'provider-homes')
  cwd = join(root, 'notes')
  providerHome = join(managedRoot, 'default', 'fictional-writer', 'claude')
  mkdirSync(join(cwd, '.claude'), { recursive: true })
  mkdirSync(providerHome, { recursive: true })
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

function settingsFile(path: string, document: object): void {
  writeFileSync(path, JSON.stringify(document))
}

async function launch(
  kind: Launch,
  home = providerHome,
  more: Pick<ProviderRuntimeContext, 'keepsNotice'> = {},
): Promise<Options> {
  let captured: Options | undefined
  const runtime = new ClaudeRuntime(
    ({ options }) => {
      captured = options
      const messages = new AsyncQueue<SDKMessage>()
      return {
        close: () => messages.close(),
        interrupt: async () => undefined,
        supportedModels: async () => [],
        [Symbol.asyncIterator]: () => messages[Symbol.asyncIterator](),
      }
    },
    async () => true,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    managedRoot,
  )
  const context = { providerHome: home, ...more }
  if (kind === 'model list') {
    await runtime.listModels(context)
  } else {
    const handle =
      kind === 'start'
        ? await runtime.start({ cwd, ...context })
        : await runtime.resume(
            { provider: 'claude', sessionId: 'fictional', cwd, rotation: 0 },
            context,
          )
    await handle.close()
  }
  if (!captured) throw new Error('No launch options reached Claude.')
  return captured
}

describe('Claude profile settings hooks', () => {
  it.each(['start', 'resume'] as const)(
    'passes hooks from a hooks-only profile on %s',
    async (kind) => {
      settingsFile(join(providerHome, 'settings.json'), { hooks: PROFILE_HOOKS })

      const options = await launch(kind)

      expect(options.settings).toMatchObject({ hooks: PROFILE_HOOKS })
      expect(options.settings).not.toHaveProperty('permissions')
      expect(options.settingSources).toEqual([])
      expect(options.hooks?.PreToolUse).toHaveLength(2)
      expect(options.hooks?.PostToolUse).toBeDefined()
      expect(options.hooks?.Stop).toBeDefined()
    },
  )

  it.each(['start', 'resume'] as const)(
    'asks the app about its own notices beside the profile’s hook of that kind on %s',
    async (kind) => {
      const theirs = { UserPromptSubmit: [{ hooks: [{ type: 'command', command: 'echo mine' }] }] }
      settingsFile(join(providerHome, 'settings.json'), { hooks: theirs })

      expect((await launch(kind)).hooks?.UserPromptSubmit).toBeUndefined()
      const options = await launch(kind, providerHome, { keepsNotice: async () => true })

      expect(options.hooks?.UserPromptSubmit).toHaveLength(1)
      expect(options.settings).toMatchObject({ hooks: theirs })
    },
  )

  it('keeps all three selected local rule lists and takes hooks only from the profile', async () => {
    settingsFile(join(providerHome, 'settings.json'), {
      hooks: PROFILE_HOOKS,
      permissions: PROFILE_RULES,
    })
    settingsFile(join(cwd, '.claude', 'settings.local.json'), {
      hooks: LOCAL_HOOKS,
      permissions: LOCAL_RULES,
    })

    expect((await launch('start')).settings).toMatchObject({
      hooks: PROFILE_HOOKS,
      permissions: {
        allow: [...PROFILE_RULES.allow, ...LOCAL_RULES.allow],
        deny: [...PROFILE_RULES.deny, ...LOCAL_RULES.deny],
        ask: [...PROFILE_RULES.ask, ...LOCAL_RULES.ask],
      },
    })
  })

  it('does not use profile hooks for a model lookup, but keeps the profile rules', async () => {
    settingsFile(join(providerHome, 'settings.json'), {
      hooks: PROFILE_HOOKS,
      permissions: PROFILE_RULES,
    })

    const options = await launch('model list')

    expect(options.settings).toMatchObject({ permissions: PROFILE_RULES })
    expect(options.settings).not.toHaveProperty('hooks')
    expect(options.settingSources).toEqual([])
  })

  it('keeps a no-hook launch free of native hooks even with project-local hooks', async () => {
    settingsFile(join(providerHome, 'settings.json'), { permissions: PROFILE_RULES })
    settingsFile(join(cwd, '.claude', 'settings.local.json'), { hooks: LOCAL_HOOKS })

    const options = await launch('start')

    expect(options.settings).toMatchObject({ permissions: PROFILE_RULES })
    expect(options.settings).not.toHaveProperty('hooks')
    expect(options.settingSources).toEqual([])
  })

  it.each(['start', 'resume'] as const)(
    'runs no profile hooks on %s when the profile turns all hooks off, as Claude Code does',
    async (kind) => {
      settingsFile(join(providerHome, 'settings.json'), {
        hooks: PROFILE_HOOKS,
        disableAllHooks: true,
        permissions: PROFILE_RULES,
      })

      const options = await launch(kind)

      expect(options.settings).not.toHaveProperty('hooks')
      expect(options.settings).not.toHaveProperty('disableAllHooks')
      expect(options.settings).toMatchObject({ permissions: PROFILE_RULES })
      expect(options.hooks?.PreToolUse).toHaveLength(2)
    },
  )

  it('says the profile settings give hooks too, since a launch from an app-made home passes them', async () => {
    settingsFile(join(providerHome, 'settings.json'), { hooks: PROFILE_HOOKS })

    expect((await launch('start')).settings).toMatchObject({ hooks: PROFILE_HOOKS })
    const note = CLAUDE_CONFIG_LAYOUT.files.find((one) => one.name === 'settings.json')?.note
    expect(note).toMatch(/hooks in a home this app made/)
    expect(note).not.toMatch(/nothing else in it is loaded/)
    expect(CLAUDE_CONFIG_LAYOUT.model).toMatch(/hooks in a home this app made/)
  })

  it('does not turn an unmanaged home into a profile hook source', async () => {
    const unmanaged = join(root, 'unmanaged')
    mkdirSync(unmanaged)
    settingsFile(join(unmanaged, 'settings.json'), { hooks: PROFILE_HOOKS })

    const options = await launch('start', unmanaged)

    expect(options.settings).not.toHaveProperty('hooks')
    expect(options.settingSources).toEqual([])
  })
})
