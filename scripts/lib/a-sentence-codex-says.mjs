// The sentences of Codex's that BroCrew matches, read from the constants the product matches them
// with, so the check at a Codex update and the product can never hold two spellings.

const MATCHED = [
  'CODEX_SIGN_IN_REFUSED_AT_ROUTING',
  'CODEX_STOPPED_FOR_A_NEW_LOGIN',
  'CODEX_ASKS_TO_SIGN_IN_AGAIN',
]

/** Each constant's name and sentence, from the text of `packages/runtime/src/codex/auth-probe.ts`. */
export function theSentencesCodexIsKnownBy(authProbeSource) {
  return MATCHED.map((name) => {
    const declared = new RegExp(`^(?:export )?const ${name} = '([^'\\n]+)'$`, 'm')
    const found = declared.exec(authProbeSource)
    if (found === null) throw new Error(`${name} is not where this check reads it`)
    return { name, sentence: found[1] }
  })
}

/** Whether a Codex program's bytes still hold that sentence, whole. */
export function theProgramStillSays(programBytes, sentence) {
  return programBytes.includes(sentence, 0, 'utf8')
}
