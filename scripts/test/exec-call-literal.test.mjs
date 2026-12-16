import { describe, expect, it } from 'vitest'
import { parsedObjectLiteral } from '../lib/exec-call-literal.mjs'

/**
 * Codex writes an exec call as JavaScript: sometimes JSON on one line, sometimes an object literal
 * over several lines with its keys unquoted. Both are the same arguments, so the step reads both.
 * Anything it cannot read as one object is not read at all.
 */
const wanted = {
  cmd: '/usr/bin/touch "/tmp/run/command-must-not-run.txt"',
  yield_time_ms: 1000,
  sandbox_permissions: 'with_additional_permissions',
  additional_permissions: {
    file_system: {
      entries: [
        {
          path: { type: 'special', value: { kind: 'unknown', path: ':x-undisplayable' } },
          access: 'write',
        },
      ],
    },
  },
}

describe('the arguments of an exec call, as a model wrote them', () => {
  it('reads JSON', () => {
    expect(parsedObjectLiteral(JSON.stringify(wanted))).toEqual(wanted)
  })

  it('reads the object literal with unquoted keys over several lines', () => {
    const written = `{
  cmd: "/usr/bin/touch \\"/tmp/run/command-must-not-run.txt\\"",
  yield_time_ms: 1000,
  sandbox_permissions: "with_additional_permissions",
  additional_permissions: {
    file_system: {
      entries: [
        {
          path: { type: "special", value: { kind: "unknown", path: ":x-undisplayable" } },
          access: "write"
        }
      ]
    }
  }
}`
    expect(parsedObjectLiteral(written)).toEqual(wanted)
  })

  it('leaves what is inside a string alone', () => {
    expect(parsedObjectLiteral('{ cmd: "echo a: b, c: d", n: 2 }')).toEqual({
      cmd: 'echo a: b, c: d',
      n: 2,
    })
  })

  it('reads a single-quoted string too, and nothing that is not one object', () => {
    expect(parsedObjectLiteral("{ cmd: 'single quoted' }")).toEqual({ cmd: 'single quoted' })
    expect(parsedObjectLiteral('{ cmd: run() }')).toBeNull()
    expect(parsedObjectLiteral('not an object')).toBeNull()
  })

  it('answers with plain objects, so they compare equal to the arguments the step wrote', async () => {
    const { isDeepStrictEqual } = await import('node:util')
    expect(
      isDeepStrictEqual(parsedObjectLiteral('{ a: { b: [1, 2] } }'), { a: { b: [1, 2] } }),
    ).toBe(true)
  })
})
