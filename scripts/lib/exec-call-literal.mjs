/**
 * The arguments of an exec call, as the model wrote them in the rollout: JSON on one line, or the
 * JavaScript object literal over several lines with its keys unquoted. Both are the same arguments.
 * Strings are copied through whole, so a colon inside one is left alone; a bare key is quoted; and
 * what then does not parse as JSON, such as a single-quoted string or a call, is read as nothing.
 * Nothing is run.
 */
export function parsedObjectLiteral(text) {
  let json = ''
  let at = 0
  while (at < text.length) {
    if (text[at] === '"') {
      let end = at + 1
      while (end < text.length && text[end] !== '"') end += text[end] === '\\' ? 2 : 1
      json += text.slice(at, end + 1)
      at = end + 1
      continue
    }
    const key = /^[A-Za-z_$][A-Za-z0-9_$]*(?=\s*:)/.exec(text.slice(at))
    if (key && /[{,]$/.test(json.trimEnd())) {
      json += JSON.stringify(key[0])
      at += key[0].length
      continue
    }
    json += text[at]
    at += 1
  }
  try {
    return JSON.parse(json)
  } catch {
    return null
  }
}
