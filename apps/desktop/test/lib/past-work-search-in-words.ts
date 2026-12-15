import { pastWorkSearchParts, pastWorkSearchPartsInWords } from '../../src/shared/past-work-search'

export function pastWorkSearchInWords(...parts: Parameters<typeof pastWorkSearchParts>): string {
  return pastWorkSearchPartsInWords(pastWorkSearchParts(...parts))
}
