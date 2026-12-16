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
        { path: { type: 'special', value: { kind: 'unknown', path: ':x-undisplayable' } }, access: 'write' },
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

  it('reads nothing it cannot read as one object', () => {
    expect(parsedObjectLiteral("{ cmd: 'single quoted' }")).toBeNull()
    expect(parsedObjectLiteral('{ cmd: run() }')).toBeNull()
    expect(parsedObjectLiteral('not an object')).toBeNull()
  })
})
