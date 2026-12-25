import { realpathSync } from 'node:fs'
import { dirname, resolve, sep } from 'node:path'
import { providerRecord, SUPPORTED_PROVIDERS, type Provider } from '@brobot2/shared'
import type { KeptRuleRemoved, KeptRules, KeptRulesFile } from '../shared/runtime-ipc'
import { providerDefinitions, providerKnowledge } from './providers/provider-table'
import { NO_LONGER_KEPT } from '../shared/kept-rule-words'

/**
 * The folders to look in for the rules of conversations that ran in one place: on one server's
 * connection, or on this computer when none is named. A server's folder counts once the server has
 * said it in full; before its first start a conversation records what was typed.
 */
export function ruleFoldersOf<T extends { readonly provider: Provider; readonly cwd: string }>(
  records: readonly T[],
  serverOf: (record: T) => string | undefined,
  connection?: string,
): string[] {
  const there = records.filter(
    (record) =>
      serverOf(record) === connection && (connection === undefined || record.cwd.startsWith('/')),
  )
  return SUPPORTED_PROVIDERS.flatMap((provider) =>
    providerKnowledge[provider].keptRules.projectFolders(there),
  )
}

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

/** The agents' own folders, where what one keeps counts in every folder BroCrew chose for it. */
export function agentsOwnRuleFolders(
  provider: Provider,
  homes: WhereRulesAreKept['homes'],
): string[] {
  return providerKnowledge[provider].keptRules.projectFolders(
    homes.map((home) => ({ provider: home.provider, cwd: dirname(home.path) })),
  )
}

/** The files these project folders keep their rules in, found now: that may run git. */
export function projectRuleFiles(provider: Provider, folders: readonly string[]): string[] {
  const { projectFile } = providerKnowledge[provider].keptRules
  return projectFile === undefined ? [] : folders.map(projectFile)
}

/** The provider folders of the account this runs in. */
export const accountsOwnFolders = (env: NodeJS.ProcessEnv, home: () => string): string[] =>
  SUPPORTED_PROVIDERS.map((provider) => providerDefinitions[provider].discovery.userHome(env, home))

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
): KeptRuleRemoved {
  const listed = readKeptRules(where)[input.provider].find((one) => one.file === input.file)
  if (listed === undefined || !listed.rules.some((one) => one.kept === input.kept)) {
    return { removed: false, why: NO_LONGER_KEPT }
  }
  if (listed.notEditedHere !== undefined) return { removed: false, why: listed.notEditedHere }
  try {
    providerKnowledge[input.provider].keptRules.remove(input.file, input.kept)
    return { removed: true }
  } catch (error) {
    return { removed: false, why: error instanceof Error ? error.message : String(error) }
  }
}
