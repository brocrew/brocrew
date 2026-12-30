import { idleOpencode } from './helpers/idle-opencode'
import { describe, expect, it, vi } from 'vitest'
import { SUPPORTED_PROVIDERS, type Provider } from '@brobot2/shared'
import * as registry from '../src/main/providers'

type Account = { readonly email: string; readonly organization?: string }
type HandleFacts = {
  account?: () => Account | null | undefined
  signInTag?: () => string | null
}
type Identity =
  | { readonly kind: 'account'; readonly account: Account }
  | { readonly kind: 'tag'; readonly tag: string }
  | null
  | undefined
type Notice = {
  readonly type: string
  readonly provider?: Provider
  readonly category?: string
  readonly label?: string
  readonly degradedFrom?: string
  readonly passing?: boolean
  readonly source?: unknown
  readonly running?: unknown
  readonly ended?: unknown
  readonly dropped?: unknown
}
interface Policy {
  readonly identity: {
    launch(handle: HandleFacts): Identity
    limit(handle: HandleFacts): Identity
  }
  readonly copy: {
    readonly carriesAcceptedAfterAccountChange: boolean
    readonly continuationNeedsAccount?: true
    readonly goesOnUnlessAnotherAccountIsNamed?: true
  }
  readonly protocol: {
    refusedGive(event: Notice): boolean
    reopenedGive(event: Notice): boolean
  }
}
function policies(): Readonly<Record<Provider, Policy>> {
  const found = Reflect.get(registry, 'providerAuthPolicies') as
    Readonly<Record<Provider, Policy>> | undefined
  expect(found, 'the provider authentication policy projection').toBeDefined()
  if (found === undefined) throw new Error('Provider authentication policies are absent')
  return found
}

describe('provider authentication policy facts', () => {
  it('requires a named account for Codex continuations only', () => {
    expect(policies().codex.copy.continuationNeedsAccount).toBe(true)
    expect(policies().claude.copy.continuationNeedsAccount).toBeUndefined()
    expect(policies().opencode.copy.continuationNeedsAccount).toBeUndefined()
  })

  it('lets a cut turn go on without a named account on Claude only', () => {
    expect(policies().claude.copy.goesOnUnlessAnotherAccountIsNamed).toBe(true)
    expect(policies().codex.copy.goesOnUnlessAnotherAccountIsNamed).toBeUndefined()
    expect(policies().opencode.copy.goesOnUnlessAnotherAccountIsNamed).toBeUndefined()
  })

  it('shares the exact policies with bound modules without reading a program, home or key', () => {
    const unread = vi.fn((): never => {
      throw new Error('No launch work during binding')
    })
    const modules = registry.createProviderModules(
      () => ({
        managedRoot: '/fictional/homes',
        defaultProfile: 'fern',
        homeOf: unread,
        profiles: unread,
        assertMayOpen: unread,
      }),
      {
        claude: { runtime: { program: unread }, home: {}, auth: { key: unread } },
        codex: { runtime: { command: unread }, home: {}, auth: { command: unread } },
        opencode: idleOpencode,
      },
    ).modules
    const definitions = policies()
    for (const provider of SUPPORTED_PROVIDERS)
      expect(Reflect.get(modules[provider], 'authPolicy')).toBe(definitions[provider])
    expect(unread).not.toHaveBeenCalled()
  })

  it('keeps a pending account distinct from a missing account and returns unsalted facts', () => {
    const own = policies().claude.identity
    const account = { email: 'fern@example.invalid', organization: 'fictional-org' }
    const tag = vi.fn(() => 'fictional-launch')
    expect(own.launch({ account: () => undefined, signInTag: tag })).toBeUndefined()
    expect(own.limit({ account: () => undefined, signInTag: tag })).toBeNull()
    expect(tag).not.toHaveBeenCalled()
    expect(own.launch({ account: () => account, signInTag: tag })).toEqual({
      kind: 'account',
      account,
    })
    expect(own.limit({ account: () => account, signInTag: tag })).toEqual({
      kind: 'account',
      account,
    })
    expect(tag).not.toHaveBeenCalled()
    expect(own.launch({ account: () => null, signInTag: tag })).toBeNull()
    expect(own.launch({ signInTag: tag })).toBeNull()
    expect(own.limit({ account: () => null, signInTag: tag })).toBeNull()
    expect(own.launch({})).toBeNull()
    expect(tag).not.toHaveBeenCalled()
  })

  it('reads only the launched tag for Codex, including on the nonwaiting limit path', () => {
    const account = vi.fn((): never => {
      throw new Error('The tag policy must not ask for account facts')
    })
    for (const read of [policies().codex.identity.launch, policies().codex.identity.limit]) {
      expect(read({ account, signInTag: () => 'native-account:fictional-account' })).toEqual({
        kind: 'tag',
        tag: 'native-account:fictional-account',
      })
      expect(read({ account })).toBeNull()
    }
    expect(account).not.toHaveBeenCalled()
  })

  it('carries accepted work through an account change on Codex alone', () => {
    expect(policies().codex.copy.carriesAcceptedAfterAccountChange).toBe(true)
    expect(policies().claude.copy.carriesAcceptedAfterAccountChange).toBe(false)
  })

  it('takes what Codex and a start say of themselves for housekeeping, whatever its name', () => {
    const own = policies().codex.protocol
    for (const label of [
      'thread/status/changed',
      'thread/readState/changed',
      'mcpServer/startupStatus/updated',
      'account/rateLimits/read',
      'account/updated',
      'plugin/launch',
      'plugin/attachment',
      'future/notice',
    ]) {
      const event = { type: 'unknown', provider: 'codex' as const, category: 'lifecycle', label }
      expect(own.refusedGive(event), label).toBe(true)
      expect(own.reopenedGive(event), label).toBe(true)
      expect(policies().claude.protocol.refusedGive(event)).toBe(false)
      expect(policies().claude.protocol.reopenedGive(event)).toBe(false)
      for (const changed of [
        { ...event, label: 'thread/reverted' },
        { ...event, label: 'sleep' },
        { ...event, label: 'thread/goal/updated' },
        { ...event, label: undefined },
        { ...event, provider: 'claude' as const },
        { ...event, type: 'error' },
        { ...event, category: 'activity' },
        { ...event, category: 'unrecognized' },
        { ...event, passing: true },
        { ...event, degradedFrom: 'fictional' },
      ]) {
        expect(own.refusedGive(changed)).toBe(false)
        expect(own.reopenedGive(changed)).toBe(false)
      }
    }
    const echo = {
      type: 'unknown',
      provider: 'codex' as const,
      category: 'echo',
      label: 'userMessage',
    }
    expect(own.refusedGive(echo)).toBe(true)
    expect(own.reopenedGive(echo)).toBe(false)
    expect(own.refusedGive({ ...echo, passing: true })).toBe(false)
    expect(own.refusedGive({ ...echo, degradedFrom: 'fictional' })).toBe(false)
    expect(own.refusedGive({ ...echo, label: 'futureMessage' })).toBe(false)
  })

  it('owns the complete empty terminal-list startup notice', () => {
    const own = policies().codex.protocol
    const empty = {
      type: 'background_work',
      source: 'thread/backgroundTerminals/list',
      running: [],
    }
    expect(own.reopenedGive(empty)).toBe(true)
    expect(own.reopenedGive({ ...empty, dropped: 0 })).toBe(true)
    expect(own.refusedGive(empty)).toBe(false)
    expect(policies().claude.protocol.reopenedGive(empty)).toBe(false)
    for (const changed of [
      { ...empty, type: 'unknown' },
      { ...empty, source: 'future/notice' },
      { ...empty, running: undefined },
      { ...empty, running: [{}] },
      { ...empty, ended: {} },
      { ...empty, dropped: 1 },
      { ...empty, provider: 'codex' as const },
      { ...empty, label: undefined },
    ])
      expect(own.reopenedGive(changed)).toBe(false)
  })
})

describe('provider-owned setup and renewal facts', () => {
  it('keeps the current setup and renewed-login sentence in its provider', () => {
    const claude = registry.providerAuthPolicies.claude
    const codex = registry.providerAuthPolicies.codex
    const setup = Reflect.get(claude, 'setup') as
      ((platform: NodeJS.Platform, program: () => string | null) => unknown) | undefined
    expect(setup).toBeTypeOf('function')
    expect(setup?.('win32', () => 'C:\\Fictional\\claude.exe')).toMatchObject({
      tool: 'Claude Code',
      shell: 'PowerShell',
      signInCommand: "& 'C:\\Fictional\\claude.exe'",
    })
    expect(
      Reflect.get(codex, 'setup')?.('darwin', () => {
        throw new Error('Codex has no installed setup program')
      }),
    ).toBeNull()
    expect(Reflect.get(claude, 'renewedNotice')).toBe(
      'BroCrew renewed your Claude Code login by running `claude` once.',
    )
    expect(Reflect.get(codex, 'renewedNotice')).toBeNull()
  })
})
