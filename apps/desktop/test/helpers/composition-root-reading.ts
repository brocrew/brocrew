/** Comments stripped first — a docblock quoting a call is not a call. */
export function code(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/[^\n]*/g, '$1')
}

/** Everything inside the parentheses of each call of `name(` in `source`, balanced. */
export function argumentsOfEach(source: string, name: string): string[] {
  const found: string[] = []
  let from = 0
  for (;;) {
    const at = source.indexOf(`${name}(`, from)
    if (at < 0) return found
    let depth = 0
    let end = at + name.length
    for (; end < source.length; end++) {
      const char = source[end]
      if (char === '(') depth += 1
      if (char === ')') {
        depth -= 1
        if (depth === 0) break
      }
    }
    found.push(source.slice(at + name.length + 1, end))
    from = end
  }
}

export const squashed = (text: string): string => text.replace(/\s+/g, ' ').trim()

/**
 * ⚑ **The two lines of `main/index.ts` this section is about**, as one predicate: the reader is
 * handed this conversation's text, composed once, and the profile's file is published from the
 * profile's text alone.
 */
export function handsTheReaderThisConversationAndPublishesOnlyTheProfiles(source: string): boolean {
  const stripped = code(source)
  const readerCalls = argumentsOfEach(stripped, 'readSessionInstructions')
  const publishCalls = argumentsOfEach(stripped, 'publishProfileBundle')
  return (
    readerCalls.length === 1 &&
    /thisConversation:\s*thisConversationSpans\(\s*context,\s*toolsToldInTextFor\(provider\),\s*provider,?\s*\)/.test(
      readerCalls[0] ?? '',
    ) &&
    stripped.split('thisConversationSpans(').length - 1 === 1 &&
    publishCalls.length === 1 &&
    squashed(publishCalls[0] ?? '') === 'provider, providerHome, composed.text' &&
    !publishCalls.some((call) => call.includes('thisConversationSpans'))
  )
}
