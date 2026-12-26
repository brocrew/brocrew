import { refusePlugin } from './verification-error'

const unpairedSurrogate = /[\uD800-\uDFFF]/u

/** Bound input bytes before parsing, then check the resulting value before schema validation. */
export function strictPluginJson(bytes: Uint8Array, maximumBytes: number): unknown {
  if (bytes.byteLength > maximumBytes) refusePlugin('limit')
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) refusePlugin('invalid')

  let parsed: unknown
  try {
    parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
  } catch {
    return refusePlugin('invalid')
  }

  let nodes = 0
  function check(value: unknown, depth: number): void {
    if (depth > 64 || ++nodes > 100_000) refusePlugin('limit')
    if (typeof value === 'string' && unpairedSurrogate.test(value)) refusePlugin('invalid')
    if (typeof value === 'number' && !Number.isFinite(value)) refusePlugin('invalid')
    if (Array.isArray(value)) {
      for (const item of value) check(item, depth + 1)
    } else if (value !== null && typeof value === 'object') {
      Object.setPrototypeOf(value, null)
      for (const [key, item] of Object.entries(value)) {
        if (unpairedSurrogate.test(key)) refusePlugin('invalid')
        check(item, depth + 1)
      }
    }
  }
  check(parsed, 0)
  return parsed
}
