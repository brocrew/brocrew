import { readFileSync } from 'node:fs'
import { initSync, tnNormalizeSentenceLang } from '@fluidinference/text-processing-rs'
import { eld } from 'eld/small'

/** The languages these rules exist for. A text in another one stays as it is. */
const KNOWN = ['en', 'de', 'es', 'fr', 'hi', 'it', 'ja', 'zh']

/**
 * Writes prices, dates, times and numbers out in words, which the voices say more surely than
 * digits. The rules are NVIDIA's (NeMo Text Processing), unchanged, and stand in the file `rules`.
 */
export function writingOut(rules: string) {
  let loaded = false
  return (text: string): string => {
    const { language } = eld.detect(text)
    if (!KNOWN.includes(language)) return text
    if (!loaded) initSync({ module: readFileSync(rules) })
    loaded = true
    // Line by line, because the rules run lines together.
    return text
      .split('\n')
      .map((line) => (line.trim() ? tnNormalizeSentenceLang(line, language) : line))
      .join('\n')
  }
}
