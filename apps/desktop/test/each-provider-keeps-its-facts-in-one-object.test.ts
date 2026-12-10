import { idleOpencode } from './helpers/idle-opencode'
import { describe, expect, it, vi } from 'vitest'
import type { Provider } from '@brobot2/shared'
import { CLAUDE_CONFIG_LAYOUT } from '@brobot2/runtime/claude'
import { CODEX_CONFIG_LAYOUT } from '@brobot2/runtime/codex'
import * as registry from '../src/main/providers'
import { authPolicy as claudeAuthPolicy } from '../src/main/providers/claude/auth-policy'
import * as claudeRegistration from '../src/main/providers/claude/registration'
import { usageWindow as claudeUsageWindow } from '../src/main/providers/claude/usage-window'
import { authPolicy as codexAuthPolicy } from '../src/main/providers/codex/auth-policy'
import { effortFromLaunchSettings } from '../src/main/providers/codex/launch-settings'
import * as codexRegistration from '../src/main/providers/codex/registration'
import { usageWindow as codexUsageWindow } from '../src/main/providers/codex/usage-window'
import { unstartedProviderModules } from './helpers/unstarted-provider-modules'

const registrations: Readonly<Record<Provider, object>> = {
  claude: claudeRegistration,
  codex: codexRegistration,
  opencode: codexRegistration,
}

/** The providers whose facts were written out before they moved into one object. */
const LANDED = ['claude', 'codex'] as const

const MODULE_FACTS = [
  'authPolicy',
  'transcripts',
  'discovery',
  'instructions',
  'memory',
  'snapshot',
  'skills',
  'keptRules',
] as const

const conflictFor = (provider: Provider) =>
  `a ${provider} sign-in is already in progress for the profile "fern" — only one can run ` +
  `at a time, because ${provider} sends its browser redirect to one fixed port on this machine. ` +
  'Finish or cancel that one, then try again.'

/**
 * What sign-in and keys were built from before the facts moved into one object, written out. The
 * auth members are a connection's own: no key is carried to every home, and each says whether a
 * sign-in is held.
 */
const AS_BEFORE = {
  claude: {
    authPolicy: claudeAuthPolicy,
    usageWindow: claudeUsageWindow,
    config: CLAUDE_CONFIG_LAYOUT,
    instructionFile: 'CLAUDE.md',
    signInKey: 'claude:fern',
    deletionWords: [
      ["the machine's conventional Claude home", 'Claude’s own folder'],
      [
        'the CLAUDE_CONFIG_DIR this shell redirects to',
        'the folder Claude is set to keep its files in',
      ],
    ],
    launch: { freshTimeoutMs: 15_000, resumeTimeoutMs: 15_000 },
    auth: ['check', 'credentialHome', 'probe', 'reprovision', 'signIn', 'signInHeld'],
  },
  codex: {
    authPolicy: codexAuthPolicy,
    usageWindow: codexUsageWindow,
    config: CODEX_CONFIG_LAYOUT,
    instructionFile: 'AGENTS.md',
    signInKey: 'codex',
    deletionWords: [
      ["the machine's conventional Codex home", 'Codex’s own folder'],
      ['the CODEX_HOME this shell redirects to', 'the folder Codex is set to keep its files in'],
    ],
    launch: {
      freshTimeoutMs: 15_000,
      resumeTimeoutMs: 60_000,
      effortFromSettings: effortFromLaunchSettings,
    },
    auth: ['check', 'credentialHome', 'reprovision', 'signIn', 'signInHeld'],
  },
} as const

function bound() {
  const unread = vi.fn((): never => {
    throw new Error('No launch work during binding')
  })
  return { unread, ...unstartedProviderModules(unread, '/fictional/homes') }
}

describe('each provider keeps its facts in one object', () => {
  it.each(LANDED)(
    '%s: the registry tables and the bound module read that one object',
    (provider) => {
      const facts = Reflect.get(registrations[provider], `${provider}Facts`) as object | undefined
      if (facts === undefined) throw new Error(`${provider} keeps no one object of its facts`)
      const { modules, unread } = bound()

      for (const member of MODULE_FACTS.filter((name) => name !== 'authPolicy'))
        expect(modules[provider][member], member).toBe(Reflect.get(facts, member))
      expect(registry.providerDefinitions[provider]).toBe(facts)
      expect(registry.providerKnowledge[provider]).toBe(facts)
      expect(modules[provider].authPolicy).toBe(registry.providerAuthPolicies[provider])
      expect(registry.providerAuthPolicies[provider]).toBe(Reflect.get(facts, 'authPolicy'))
      expect(unread).not.toHaveBeenCalled()
    },
  )
})

describe('what sign-in and keys are built from is as it was', () => {
  it.each(LANDED)(
    '%s: the bound module and the sign-in facts are unchanged',
    (provider) => {
      const was = AS_BEFORE[provider]
      const { modules, access, unread } = bound()
      const module = modules[provider]

      expect(Object.keys(module).sort()).toEqual([...MODULE_FACTS, 'runtimeFor'].sort())
      expect(Object.keys(access[provider]).sort()).toEqual(['auth', 'home', 'prepareLaunch'])
      expect(Object.keys(access[provider].auth).sort()).toEqual(was.auth)
      expect(Object.keys(access[provider].home)).toEqual(['prepare'])
      expect(module.authPolicy).toBe(registry.providerAuthPolicies[provider])
      expect(module.authPolicy).toBe(was.authPolicy)

      const definition = registry.providerDefinitions[provider]
      expect(definition.signInKey('fern')).toBe(was.signInKey)
      expect(definition.signInConflict('fern', 'fern').message).toBe(
        `a ${provider} sign-in is already in progress for this profile`,
      )
      expect(definition.signInConflict('fern', 'moss').message).toBe(conflictFor(provider))
      expect(definition.config).toBe(was.config)
      expect(definition.usageWindow).toBe(was.usageWindow)
      expect(definition.workspaceInstructionFile).toBe(was.instructionFile)
      expect(definition.deletionWords).toEqual(was.deletionWords)
      expect(definition.launch).toEqual(was.launch)
      expect(unread).not.toHaveBeenCalled()
    },
  )

  it.each(LANDED)(
    '%s: the key seam it was given still decides a launch that asks for an API key',
    async (provider) => {
      const unread = vi.fn((): never => {
        throw new Error('Nothing else is read for a key that is gone')
      })
      const claudeKey = vi.fn(async () => null)
      const codexKey = vi.fn(async () => null)
      const modules = registry.createProviderModules(
        () => ({
          managedRoot: '/fictional/homes',
          defaultProfile: 'fern',
          homeOf: unread,
          profiles: unread,
          assertMayOpen: unread,
        }),
        {
          claude: { runtime: { program: unread, key: claudeKey }, home: {}, auth: {} },
          codex: {
            runtime: { command: unread },
            home: { key: { current: codexKey, change: unread } },
            auth: { command: unread },
          },
          opencode: idleOpencode,
        },
      ).access
      expect(claudeKey).not.toHaveBeenCalled()
      expect(codexKey).not.toHaveBeenCalled()

      await expect(
        modules[provider].prepareLaunch('fern', {
          id: 'fern-key',
          provider,
          authMethod: 'api-key',
        } as never),
      ).rejects.toThrow('The selected API key is unavailable')
      expect(provider === 'claude' ? claudeKey : codexKey).toHaveBeenCalledOnce()
      expect(unread).not.toHaveBeenCalled()
    },
  )
})
