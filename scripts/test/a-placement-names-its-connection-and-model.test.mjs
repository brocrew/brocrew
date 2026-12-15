import { describe, expect, it } from 'vitest'
import { liveScriptSource } from './live-script-source.mjs'
import { onTheWire } from '../lib/front-door.mjs'

/**
 * A new conversation names its connection and its model, or the app refuses it. The live smokes
 * place conversations through `createSession`, so every placement they send names both.
 */
describe('a placement as it goes on the wire', () => {
  const MODELS = { claude: 'haiku', codex: 'gpt-fictional-small' }

  it('names the provider’s sign-in and the model the table holds for it', () => {
    expect(onTheWire({ provider: 'codex', cwd: '/work' }, MODELS)).toEqual({
      provider: 'codex',
      cwd: '/work',
      connectionId: 'codex:sign-in',
      model: 'gpt-fictional-small',
    })
    expect(onTheWire({ provider: 'claude' }, MODELS)).toMatchObject({
      connectionId: 'claude:sign-in',
      model: 'haiku',
    })
  })

  it('keeps a connection and a model the step named', () => {
    const named = { provider: 'claude', connectionId: 'claude:api-key', model: 'sonnet' }
    expect(onTheWire(named, MODELS)).toEqual(named)
  })

  it('leaves a placement with no provider as it was, for the app to refuse in its own words', () => {
    const none = { cwd: '/work' }
    expect(onTheWire(none, MODELS)).toEqual(none)
  })
})

describe('the live smokes', () => {
  /** Each `window.api.runtime.createSession(` call, up to its closing parenthesis. */
  const callsIn = (source) => {
    const calls = []
    for (const found of source.matchAll(/window\.api\.runtime\.createSession\(/g)) {
      const line = source.slice(source.lastIndexOf('\n', found.index) + 1, found.index)
      if (/^\s*(\/\/|\*|\/\*)/.test(line)) continue
      let depth = 1
      let end = found.index + found[0].length
      while (depth > 0 && end < source.length) {
        depth += source[end] === '(' ? 1 : source[end] === ')' ? -1 : 0
        end += 1
      }
      calls.push(source.slice(found.index, end))
    }
    return calls
  }
  const NAMES_BOTH = /onTheWire\(|connectionId[\s\S]*model|model[\s\S]*connectionId/
  // A call may send a payload built just above it, which must itself come from the helper.
  const FROM_THE_HELPER = /const wire = JSON\.stringify\(onTheWire\(/

  for (const script of ['ui-live-smoke.mjs', 'packaged-smoke.mjs']) {
    it(`${script} names a connection and a model in every conversation it creates`, () => {
      const calls = callsIn(liveScriptSource(script))
      expect(calls.length).toBeGreaterThan(0)
      for (const call of calls) {
        if (call.includes('${wire}')) expect(liveScriptSource(script)).toMatch(FROM_THE_HELPER)
        else expect(call, call).toMatch(NAMES_BOTH)
      }
    })
  }
})
