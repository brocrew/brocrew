import { readFileSync } from 'node:fs'
import { initSync, tnNormalizeSentenceLang } from '@fluidinference/text-processing-rs'
import { eld } from 'eld/small'
import type { Logger } from '../../shared/logger.js'

/** The languages these rules exist for. A text in another one stays as it is. */
const KNOWN = ['en', 'de', 'es', 'fr', 'hi', 'it', 'ja', 'zh']

/**
 * Writes prices, dates, times and numbers out in words, which the voices say more surely than
 * digits: first the whole text, which tells the language, then each of its lines. The rules are
 * NVIDIA's (NeMo Text Processing), unchanged, and stand in the file `rules`.
 */
export function writingOut(rules: string, logger: Logger) {
  let loaded = false
  return (text: string) => {
    const { language } = eld.detect(text)
    return (line: string): string => {
      if (!KNOWN.includes(language) || !line.trim()) return line
      try {
        if (!loaded) initSync({ module: readFileSync(rules) })
        loaded = true
        return tnNormalizeSentenceLang(line, language)
      } catch {
        // Better spoken as it stands than not at all.
        logger.warn('a text was not written out')
        return line
      }
    }
  }
}
