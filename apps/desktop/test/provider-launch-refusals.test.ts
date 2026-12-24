import { aLaunchThatDidNotStart } from '../src/main/runtime/agent-tools'
import { describe, expect, it } from 'vitest'
import { AuthUnavailableError, StartRefused } from '@brobot2/runtime'
import { NoCodexSignInOnThisComputerError } from '@brobot2/runtime/codex'
import { ClaudeUnavailableError } from '@brobot2/runtime/claude'
import { providerAuthPolicies } from '../src/main/providers/index'
import { CodexUnavailableError } from '@brobot2/runtime/codex'
import { whyALaunchWasRefused } from '../src/main/runtime/launch-refusal'

function classifier(
  provider: keyof typeof providerAuthPolicies,
): (error: unknown) => 'profile' | 'program' | 'no-copy' | null {
  const read = Reflect.get(providerAuthPolicies[provider], 'launchRefusal') as
    ((error: unknown) => 'profile' | 'program' | 'no-copy' | null) | undefined
  expect(read).toBeTypeOf('function')
  if (read === undefined) throw new Error('The provider launch classifier is absent')
  return read
}

const refusedStart = (more: { readonly byItsConnection?: true }) =>
  new StartRefused('opencode', 'fictional request', 'Fictional words.', { cause: null, ...more })

describe('provider-owned native launch facts', () => {
  it('classifies only the native program failure for Claude', () => {
    const read = classifier('claude')
    expect(read(new ClaudeUnavailableError('fictional unavailable program'))).toBe('program')
    expect(read(new CodexUnavailableError('fictional other program'))).toBeNull()
    expect(read(new AuthUnavailableError('claude', 'fictional unavailable login'))).toBeNull()
    expect(read(new Error('ClaudeUnavailableError'))).toBeNull()
  })

  it('keeps a missing Codex sign-in distinct from its unavailable program', () => {
    const read = classifier('codex')
    expect(read(new NoCodexSignInOnThisComputerError('fictional missing copy'))).toBe('no-copy')
    expect(read(new CodexUnavailableError('fictional unavailable program'))).toBe('program')
    expect(read(new ClaudeUnavailableError('fictional other program'))).toBeNull()
    expect(read(new AuthUnavailableError('codex', 'fictional unavailable login'))).toBeNull()
    expect(read(new Error('NoCodexSignInOnThisComputerError'))).toBeNull()
  })

  it.each([
    [new AuthUnavailableError('codex', 'fictional unavailable login'), 'sign-in'],
    [new AuthUnavailableError('claude', 'fictional unavailable login'), 'sign-in'],
    [new ClaudeUnavailableError('fictional unavailable program'), 'program'],
    [new CodexUnavailableError('fictional unavailable program'), 'program'],
    [refusedStart({ byItsConnection: true }), 'connection'],
    [
      new Error('fictional reopening', { cause: refusedStart({ byItsConnection: true }) }),
      'connection',
    ],
    [refusedStart({}), null],
    [new Error('NoCodexSignInOnThisComputerError: fictional prose only'), null],
  ])('keeps the existing shared refusal answer %#', (error, expected) => {
    expect(whyALaunchWasRefused(error)).toBe(expected)
  })
})

it('keeps a typed auth refusal generic when its provider is not registered', () => {
  const error = new AuthUnavailableError('claude', 'fictional unavailable login')
  Reflect.set(error, 'provider', 'fictional-provider')
  expect(aLaunchThatDidNotStart(error)).toEqual({
    rail: 'agent-did-not-start',
    because: 'its-sign-in-is-unusable',
    what: 'sign-in',
    provider: 'fictional-provider',
  })
})
