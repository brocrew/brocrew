import { describe, expect, it } from 'vitest'
import { codexSignInTagIn } from '@brobot2/runtime/codex'
import { keyPolicies, loginReaders } from '../src/main/connections'
import { providerAuthPolicies } from '../src/main/providers/index'

/**
 * Design §3.4b: checking a key and naming the login a folder holds belong to the connection kind
 * pieces; the provider keeps how its program refuses and the words for it.
 */
describe('what left the provider’s auth policy', () => {
  it.each(['claude', 'codex'] as const)('%s: no key check and no login reader', (provider) => {
    const policy = providerAuthPolicies[provider]
    expect(policy).not.toHaveProperty('key')
    expect(policy.remembersRejectedMachineLogin).toBeDefined()
    expect(policy.remembersRejectedMachineLogin).not.toHaveProperty('loginIn')
  })

  it('is answered by the kind pieces: both key checks, and Codex’s login reader alone', () => {
    expect(Object.keys(keyPolicies).sort()).toEqual(['claude', 'codex'])
    expect(loginReaders.codex).toBe(codexSignInTagIn)
    expect(loginReaders.claude).toBeUndefined()
  })
})
