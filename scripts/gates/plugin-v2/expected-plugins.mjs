// The plugins the public list must carry for each hosted target. This table is fixed here on
// purpose: it is what the list is checked against, so it is never read from the list itself.
// A plugin added to or removed from a target's list fails the Review until this table says so.
export const TARGET_PLUGINS = Object.freeze({
  'darwin/arm64': Object.freeze(['chrome', 'elevenlabs', 'google', 'whatsapp']),
  'win32/x64': Object.freeze(['chrome', 'elevenlabs', 'whatsapp']),
})

// What the network step calls its request for the public list. The step that notes the requests and
// the one that checks the notes both read it here, so they cannot disagree.
export const LIST_REQUEST = 'list'

// The plugins the packaged app is driven through (review, install, configure, remove).
export const JOURNEY_PLUGINS = Object.freeze(['chrome', 'whatsapp'])

/** Null when `ids` is exactly the target's plugin set, else a message naming what is wrong. */
export function pluginSetFailure(os, cpu, ids) {
  const target = `${os}/${cpu}`
  const expected = TARGET_PLUGINS[target]
  if (!expected) return `No plugin set is defined for target ${target}`
  const seen = new Set(),
    duplicate = new Set()
  for (const id of ids) (seen.has(id) ? duplicate : seen).add(id)
  const missing = expected.filter((id) => !seen.has(id))
  const unexpected = [...seen].filter((id) => !expected.includes(id)).sort()
  const problems = [
    missing.length && `missing ${missing.join(', ')}`,
    unexpected.length && `unexpected ${unexpected.join(', ')}`,
    duplicate.size && `listed twice ${[...duplicate].sort().join(', ')}`,
  ].filter(Boolean)
  return problems.length
    ? `Missing target archives for ${target}: ${problems.join('; ')} (expected ${expected.join(', ')})`
    : null
}
