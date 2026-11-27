import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

/**
 * The name handed over: a quoted name, a name that stands for one (such as `DRAFTS_FILE` or
 * `segment(file.name)`), or anything else, which is kept so a test can see it.
 */
const NAMED = String.raw`(?:'([^']*)'|([A-Za-z_$][\w$.]*(?:\([^)]*\))?)|([^,)]+?))(?=\s*[,)])`

/**
 * Where the app puts something at the top of a workspace folder: a path joined straight onto
 * `userData` (the app's own name for that folder, or Electron's), or a name handed to one of the
 * helpers that read and write a small workspace file.
 *
 * It cannot see a path built on a folder variable with another name that goes through neither
 * helper.
 */
const ONTO_THE_WORKSPACE = [
  new RegExp(
    String.raw`\bjoin\(\s*(?:(?:[A-Za-z_$][\w$]*\.)*userData|app\.getPath\('userData'\))\s*,\s*${NAMED}`,
    'g',
  ),
  new RegExp(
    String.raw`(?<!function )\b(?:readSmallJson|writeWorkspaceFile)\(\s*[^,()]+,\s*${NAMED}`,
    'g',
  ),
]

/** A constant spelled as one quoted name, such as `const DRAFTS_FILE = 'drafts.json'`. */
const NAMED_CONSTANT = /\bconst ([A-Z][A-Z0-9_]*) = '([^']+)'/g

export interface NamesOnTheWorkspace {
  /** Each name, with the source files that put it there. */
  readonly names: ReadonlyMap<string, readonly string[]>
  /** Each place whose name is neither quoted nor such a constant, as `file: name`. */
  readonly unread: readonly string[]
}

/** The TypeScript under `root`, by path, with its white space folded. */
function sourcesUnder(root: string): Map<string, string> {
  const sources = new Map<string, string>()
  for (const path of readdirSync(root, { recursive: true, encoding: 'utf8' })) {
    if (!path.endsWith('.ts') || path.endsWith('.d.ts')) continue
    const text = readFileSync(join(root, path), 'utf8').replace(/\s+/g, ' ')
    sources.set(path.replaceAll('\\', '/'), text)
  }
  return sources
}

/**
 * The names the TypeScript under `root` puts at the top of a workspace folder. A constant it
 * imports may be declared under `root` or under one of `constantsFrom`.
 */
export function namesOnTheWorkspace(
  root: string,
  constantsFrom: readonly string[] = [],
): NamesOnTheWorkspace {
  const sources = sourcesUnder(root)

  const constants = new Map<string, Set<string>>()
  for (const text of [sources, ...constantsFrom.map(sourcesUnder)].flatMap((each) => [
    ...each.values(),
  ])) {
    for (const [, name, value] of text.matchAll(NAMED_CONSTANT)) {
      constants.set(name!, (constants.get(name!) ?? new Set()).add(value!))
    }
  }

  const names = new Map<string, string[]>()
  const unread: string[] = []
  for (const [file, text] of sources) {
    for (const pattern of ONTO_THE_WORKSPACE) {
      for (const [, quoted, constant, other] of text.matchAll(pattern)) {
        const values = quoted !== undefined ? [quoted] : [...(constants.get(constant ?? '') ?? [])]
        if (values.length === 0) unread.push(`${file}: ${(constant ?? other)!.trim()}`)
        for (const value of values) names.set(value, [...(names.get(value) ?? []), file])
      }
    }
  }
  return { names, unread: unread.sort() }
}
