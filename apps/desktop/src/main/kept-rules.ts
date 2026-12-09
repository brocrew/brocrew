import { realpathSync } from 'node:fs'
import { resolve, sep } from 'node:path'
import { providerRecord, type Provider } from '@brobot2/shared'
import type { KeptRuleRemoved, KeptRules, KeptRulesFile } from '../shared/runtime-ipc'
import { providerKnowledge } from './providers/index'
import { NO_LONGER_KEPT } from '../shared/kept-rule-words'

/**
 * projectFiles are settings files already located (locating one runs git off the main
 * thread); homes are the agent homes.
 */
export interface WhereRulesAreKept {
  readonly projectFiles: Readonly<Record<Provider, readonly string[]>>
  readonly homes: readonly { readonly provider: Provider; readonly path: string }[]
  /** The person's own provider folders: rules in them are listed but not removed here. */
  readonly personsOwn: readonly string[]
}

export function readKeptRules(where: WhereRulesAreKept): KeptRules {
  const homesOf = (provider: Provider): string[] =>
    where.homes.filter((home) => home.provider === provider).map((home) => home.path)
  const marked = (file: KeptRulesFile): KeptRulesFile =>
    inThePersonsOwn(file.file, where.personsOwn) ? { ...file, notEditedHere: PERSONS_OWN } : file
  return providerRecord((provider) =>
    providerKnowledge[provider].keptRules
      .files(homesOf(provider), where.projectFiles[provider])
      .map(marked),
  )
}

const PERSONS_OWN = 'it is in your own provider folder, which BroCrew does not write to'

/** Compared by real path when it resolves, so a link into one of those folders counts. */
function inThePersonsOwn(file: string, personsOwn: readonly string[]): boolean {
  const real = realOrResolved(file)
  return personsOwn.some((folder) => {
    const root = realOrResolved(folder)
    return real === root || real.startsWith(`${root}${sep}`)
  })
}

function realOrResolved(path: string): string {
  try {
    return realpathSync(path)
  } catch {
    return resolve(path)
  }
}

/**
 * Removes the rule only if a fresh read of its file still lists it and the file is
 * outside the person's own folders. A refusal or a failed removal comes back as `why`.
 * The file is rewritten without a lock, so a rule a provider appends meanwhile can be lost.
 */
export function removeKeptRule(
  where: WhereRulesAreKept,
  input: { readonly provider: Provider; readonly file: string; readonly kept: string },
  platform: NodeJS.Platform = process.platform,
): KeptRuleRemoved {
  const listed = readKeptRules(where)[input.provider].find((one) => one.file === input.file)
  if (listed === undefined || !listed.rules.some((one) => one.kept === input.kept)) {
    return { removed: false, why: NO_LONGER_KEPT }
  }
  if (listed.notEditedHere !== undefined) return { removed: false, why: listed.notEditedHere }
  try {
    providerKnowledge[input.provider].keptRules.remove(input.file, input.kept, platform)
    return { removed: true }
  } catch (error) {
    return { removed: false, why: error instanceof Error ? error.message : String(error) }
  }
}
