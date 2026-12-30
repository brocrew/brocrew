import { escaped, markedValueAt, markNamesIn } from './named-in-a-reply'
import {
  MAX_MESSAGE_PATH_LENGTH,
  MAX_MESSAGE_PATHS,
  type MessagePath,
} from '../../../shared/runtime-ipc'
import {
  isLocalLinkPath,
  isNetworkPath,
  LOCAL_LINK_START,
  LOCAL_LINK_END,
  REMOVED_BACKSLASH,
} from './markdown'
import type { FolderSize } from '../../../shared/runtime-ipc-parts/resources'
import {
  COPYING_FOLDER,
  folderAmount,
  OPEN_FOLDER_COPY,
  PREPARING_FOLDER,
} from '../../../shared/folder-copy-words'
import type { FoundMessagePath } from './message-paths'
import { hasPreview } from '../../../shared/documents'

/**
 * Path-like text in a rendered message. A prose path becomes a control only once main
 * answers found: true. The walk is named-in-a-reply.ts's: <pre>, <a>, <button> are left.
 */

/**
 * Stands for `&amp;` while paths are looked for. The walk steps around entities, and unlike <, >
 * and ", an ampersand is common in a folder's name ("Smith & Sons").
 */
const AMPERSAND = '\uFDD1'
const withAmpersandsHeld = (html: string): string => html.replaceAll('&amp;', AMPERSAND)
const withAmpersandsBack = (html: string): string => html.replaceAll(AMPERSAND, '&amp;')

/** markdown-it has already turned <, > and " into entities, which the walk steps around. */
const A_SHOWN_RUN = /[^\t\r\n<>"'`()[\]{}|]+/g
/** The walk's run: a shown run, joined over any character whose backslash an escape removed. */
const A_RUN = /(?:[^\t\r\n<>"'`()[\]{}|\uFDD0]|\uFDD0[^\s<>])+/g
const REMOVED = new RegExp(REMOVED_BACKSLASH, 'g')

/** A run as the agent wrote it: each removed backslash back in its place, at the same length. */
const asWritten = (run: string): string => run.replace(REMOVED, '\\')
const asShown = (run: string): string => run.replace(REMOVED, '')
const MAX_PREFIXES = 8

/** Runs are already as long as they can be, so nothing next to one makes it part of a word. */
const NOTHING = /(?!)/

/** Sentence punctuation after a path, or a `:line` or `:line:column` an agent put after a file. */
const A_TAIL = /(?:[.,:;!?]+|:\d+(?::\d+)?)$/

const A_DRIVE = /^[A-Za-z]:[\\/][^\\/]/
const FROM_HOME = /^~[\\/][^\\/]/
const FROM_ROOT = /^\/[^/]/
const FROM_HERE = /^\.\.?\/[^/]/
/** A last segment with an extension (`report.md`, `.env`). */
const A_FILE_NAME = /(?:^|\/)[^/]*\.[A-Za-z][A-Za-z0-9_-]*$/
const A_FOLDER_NAME = /[^/]\/$/
/** A file named without any folder (`shopping.txt`), read only where the caller allows it. */
const A_BARE_NAME = /^[^/\\:*?]+\.[A-Za-z][A-Za-z0-9_-]*$/

/** Splits a run into the path as written and whatever follows it that is not part of it. */
export function pathIn(run: string): { path: string; tail: string } | null {
  const path = withoutItsTail(run)
  if (path.length < 2 || path.length > MAX_MESSAGE_PATH_LENGTH) return null
  if (!isAPath(path)) return null
  return { path, tail: run.slice(path.length) }
}

function withoutItsTail(run: string): string {
  let path = run
  for (let tail = A_TAIL.exec(path); tail !== null && tail.index > 0; tail = A_TAIL.exec(path)) {
    path = path.slice(0, tail.index)
  }
  return path
}

function bareNameIn(word: string): string | null {
  const name = withoutItsTail(word)
  return name.length <= MAX_MESSAGE_PATH_LENGTH && A_BARE_NAME.test(name) ? name : null
}

function isAPath(text: string): boolean {
  const drive = A_DRIVE.test(text)
  // A colon past a drive letter is a scheme, `host:path`, `C:foo` or a stream; none of
  // these, a share, a device path or `//` is a path here.
  if (text.includes(':', drive ? 2 : 0)) return false
  if (text.startsWith('\\\\') || text.startsWith('//')) return false
  if (/[*?]/.test(text)) return false
  if (drive) return true
  if (FROM_HOME.test(text) || FROM_ROOT.test(text) || FROM_HERE.test(text)) return true
  if (!text.includes('/') || text.startsWith('/')) return false
  return A_FILE_NAME.test(text) || A_FOLDER_NAME.test(text)
}

interface PathCandidate {
  start: number
  path: string
  preferred: boolean
  bare?: true
}

interface PathBudget {
  starts: number
  /** How many bare file names are read too; none unless the caller allows them. */
  bare: number
}
const budgetOf = (bare: boolean): PathBudget => ({
  starts: MAX_MESSAGE_PATHS,
  bare: bare ? MAX_MESSAGE_PATHS : 0,
})

/** Up to eight prefixes per path start, keeping file and folder endings over others. */
function candidatesIn(shown: string, budget: PathBudget): PathCandidate[] {
  if (budget.starts === 0) return []
  const run = shown.replaceAll(AMPERSAND, '&')
  const words = /[^ ]+/g
  const candidates: PathCandidate[] = []
  let covered = 0
  for (let hit = words.exec(run); hit !== null && budget.starts > 0; hit = words.exec(run)) {
    const word = hit[0]
    if (word.length > MAX_MESSAGE_PATH_LENGTH + 16) continue
    if (pathIn(word) === null && (!word.includes('/') || pathIn(`${word}/x.md`) === null)) {
      // Inside a path with spaces it is that path's end, not a file of this folder.
      const name = budget.bare > 0 && hit.index >= covered ? bareNameIn(word) : null
      if (name === null) continue
      budget.bare -= 1
      candidates.push({ start: hit.index, path: name, preferred: false, bare: true })
      continue
    }
    budget.starts -= 1
    const start = hit.index
    const prefixes: PathCandidate[] = []
    let firstComplete: PathCandidate | null = null
    let complete = false
    const following = /[^ ]+/g
    following.lastIndex = start
    for (let token = following.exec(run); token !== null; token = following.exec(run)) {
      const next = token[0]
      const end = token.index + next.length
      if (end - start > MAX_MESSAGE_PATH_LENGTH + 16) break
      if (token.index > start) {
        const rooted =
          A_DRIVE.test(next) || FROM_HOME.test(next) || FROM_ROOT.test(next) || FROM_HERE.test(next)
        if (rooted || (complete && pathIn(next) !== null)) break
      }
      const found = pathIn(run.slice(start, end))
      if (found === null) continue
      const preferred = A_FILE_NAME.test(found.path) || A_FOLDER_NAME.test(found.path)
      complete ||= preferred
      const candidate = { start, path: found.path, preferred }
      if (preferred && firstComplete === null) firstComplete = candidate
      if (prefixes.length < MAX_PREFIXES) prefixes.push(candidate)
      else {
        let fallback = prefixes.length - 1
        while (fallback >= 0 && prefixes[fallback]!.preferred) fallback -= 1
        if (preferred) {
          let replace = fallback < 0 ? MAX_PREFIXES - 1 : fallback
          if (prefixes[replace] === firstComplete) replace -= 1
          if (replace >= 0) prefixes[replace] = candidate
        } else if (fallback > 0) prefixes[fallback] = candidate
      }
    }
    const fileEnd = firstComplete?.path.length ?? 0
    const reach = fileEnd || Math.max(0, ...prefixes.map((one) => one.path.length))
    covered = Math.max(covered, start + reach)
    candidates.push(...prefixes.filter((one) => one.path.length >= fileEnd))
  }
  return candidates
}

/** A candidate placed in the walk's run, which may hold removed backslashes. */
interface PlacedCandidate extends PathCandidate {
  end: number
}

/**
 * A run's candidates as it is shown, then, where an escape removed a backslash inside one, the
 * Windows path as the agent wrote it. Only a drive-rooted path is read as written: elsewhere the
 * backslash was markdown's escape, as in `my\_notes.md`.
 */
function placedIn(run: string, budget: PathBudget, writtenBudget: PathBudget): PlacedCandidate[] {
  const placed: PlacedCandidate[] = []
  A_SHOWN_RUN.lastIndex = 0
  for (let part = A_SHOWN_RUN.exec(run); part !== null; part = A_SHOWN_RUN.exec(run)) {
    const at: number[] = []
    for (let index = 0; index < part[0].length; index += 1)
      if (part[0][index] !== REMOVED_BACKSLASH) at.push(part.index + index)
    for (const found of candidatesIn(asShown(part[0]), budget)) {
      const start = at[found.start]!
      const end = at[found.start + found.path.length - 1]! + 1
      placed.push({ ...found, start, end })
    }
  }
  if (!run.includes(REMOVED_BACKSLASH)) return placed
  for (const found of candidatesIn(asWritten(run), writtenBudget)) {
    const end = found.start + found.path.length
    if (A_DRIVE.test(found.path) && run.slice(found.start, end).includes(REMOVED_BACKSLASH))
      placed.push({ ...found, end })
  }
  return placed
}

/** Local link destinations and file/folder endings come ahead of other prefixes. */
export function pathsNamedIn(rendered: string, bareNames = false): string[] {
  const budget = budgetOf(bareNames)
  const writtenBudget = budgetOf(false)
  const preferred = new Set<string>()
  const other = new Set<string>()
  const bare = new Set<string>()
  const held = withAmpersandsHeld(rendered)
  const links = localLinksIn(held)
  // A local link is asked about by its destination; a network share is not asked about.
  for (const link of links) {
    if (preferred.size < MAX_MESSAGE_PATHS && !isNetworkPath(link.path)) preferred.add(link.path)
  }
  // Each local link becomes an empty <a> slot, which the walk skips.
  const html = localSlotsIn(held, links)
  markNamesIn(html, {
    pattern: A_RUN,
    boundary: NOTHING,
    mark: (run) => {
      for (const found of placedIn(run, budget, writtenBudget)) {
        const named = found.bare ? bare : found.preferred ? preferred : other
        if (named.size < MAX_MESSAGE_PATHS) named.add(found.path)
      }
      return run
    },
  })
  const paths = [...new Set([...preferred, ...other])]
  // Beside a path that ends in the same name, a bare one may mean that file.
  const elsewhere = new Set(paths.map((path) => path.slice(path.search(/[^/\\]*$/))))
  return [...paths, ...[...bare].filter((name) => !elsewhere.has(name))].slice(0, MAX_MESSAGE_PATHS)
}

/** What the markup says about where a path is shown, and whether a press may open it. */
export interface FolderCopyView {
  readonly preparing?: boolean
  readonly copying?: boolean
  readonly size?: FolderSize
}

export interface PathWords {
  readonly folderCopy?: (text: string) => FolderCopyView | undefined
  /** False when this window has no open call. */
  readonly canOpen: boolean
  /** "Finder", "Explorer" or "your file manager". */
  readonly fileManager: string
  /** This window has a panel: a file of this computer that it can show opens there from its name. */
  readonly panel?: boolean
}

/** The attribute the Open control carries the text on, and the Copy control's. */
const PATH_ATTRIBUTE = 'data-message-path'
const COPY_ATTRIBUTE = 'data-message-path-copy'
/**
 * A name that a press opens. Where the Open control beside it does the same, that control is left out
 * for the keyboard and for a screen reader. It has no `href`: Chromium lets nobody begin to select
 * text in a link that has one, or in a button.
 */
const NAME_ATTRIBUTE = 'data-message-name'
const PRESSABLE = `role="link" tabindex="0" ${NAME_ATTRIBUTE}`
const BESIDE_ITS_NAME = 'tabindex="-1" aria-hidden="true"'

/** A sprite glyph, named by its whole fragment (`#i-copy`). */
const icon = (fragment: string): string =>
  `<svg class="icon" aria-hidden="true"><use href="${fragment}"></use></svg>`

/** A rendered label keeps its destination available on hover and to assistive technology. */
function pathText(display: string, absolute: string, label?: string, pressable = false): string {
  if (pressable)
    return label === undefined
      ? `<a class="message-path-text" data-cy="message-path-text" ${PRESSABLE} title="${absolute}">${display}</a>`
      : `<a class="message-path-label" ${PRESSABLE} title="${absolute}">${label}</a>`
  return label === undefined
    ? `<span class="message-path-text" data-cy="message-path-text" title="${absolute}">${display}</span>`
    : `<span class="message-path-label" role="group" title="${absolute}" aria-label="${absolute}">${label}</span>`
}

/**
 * The Copy path control, wherever a path is copied. The path arrives escaped; a carriage return is
 * written as a reference, because the HTML parser would turn a literal one into a line feed.
 */
export function copyPathMarkup(absolute: string, cy = 'message-path-copy'): string {
  const exact = absolute.replace(/\r/g, '&#13;')
  return (
    `<button type="button" class="message-path-icon" data-cy="${cy}" ` +
    `${COPY_ATTRIBUTE}="${exact}" title="Copy path" aria-label="Copy path">${icon('#i-copy')}</button>`
  )
}

/** The path as text a person can read and select, then its Copy control. Values arrive escaped. */
function pathAndCopy(
  kind: string,
  display: string,
  absolute: string,
  label?: string,
  pressable = false,
): string {
  return (
    `<span class="message-path" data-kind="${kind}">` +
    pathText(display, absolute, label, pressable) +
    copyPathMarkup(absolute)
  )
}

/** Copy carries main's resolved absolute path; Open carries the text as written. */
function pathMarkup(
  found: FoundMessagePath,
  words: PathWords,
  display: string = found.text,
  label?: string,
): string {
  const opens = words.canOpen && (found.opens || found.onServer === true)
  const name = !opens
    ? escaped(`Show in ${words.fileManager}`)
    : found.onServer
      ? 'Open a copy'
      : 'Open file'
  // This window can't bring a server's file here, and there is nothing of it to show.
  if (found.onServer && !opens)
    return pathAndCopy(found.kind, escaped(display), escaped(found.absolute), label) + '</span>'
  if (found.onServer && found.kind === 'folder' && opens) {
    const status = words.folderCopy?.(found.text)
    const line = status?.copying ? COPYING_FOLDER : status?.preparing ? PREPARING_FOLDER : undefined
    const amount = status?.size
      ? `<span class="message-folder-size" data-cy="folder-copy-size">${escaped(folderAmount(status.size))}</span>`
      : ''
    return (
      pathAndCopy(found.kind, escaped(display), escaped(found.absolute), label) +
      amount +
      `<button type="button" class="message-path-icon message-folder-open" data-cy="message-path" ` +
      `${PATH_ATTRIBUTE}="${escaped(found.text)}" data-opens="true" ` +
      `title="${OPEN_FOLDER_COPY}" aria-label="${OPEN_FOLDER_COPY}"${line ? ' disabled aria-disabled="true"' : ''}>` +
      `${OPEN_FOLDER_COPY}</button>` +
      (line
        ? `<span class="message-folder-size" role="status" data-cy="folder-copy-progress">${line}</span>`
        : '') +
      '</span>'
    )
  }
  const inThePanel =
    words.panel === true && !found.onServer && found.kind === 'file' && hasPreview(found.name)
  return (
    pathAndCopy(found.kind, escaped(display), escaped(found.absolute), label, true) +
    `<button type="button" class="message-path-icon" data-cy="message-path" ` +
    `${inThePanel ? '' : BESIDE_ITS_NAME} ${PATH_ATTRIBUTE}="${escaped(found.text)}" data-opens="${opens ? 'true' : 'false'}" ` +
    `title="${name}" aria-label="${name}">${icon(opens ? '#i-open' : '#i-folder')}</button></span>`
  )
}

/** A path main has not answered for yet: its text only, until the icons can say what they do. */
function pendingPathMarkup(path: string, label?: string): string {
  const said = escaped(path)
  return `<span class="message-path" data-kind="file">` + pathText(said, said, label) + `</span>`
}

/** A network share is never asked about, so Open stays disabled and says why. */
function networkPathMarkup(path: string, label?: string): string {
  const said = escaped(path)
  return (
    pathAndCopy('file', said, said, label) +
    `<button type="button" class="message-path-icon" data-cy="message-path-network" ` +
    `aria-disabled="true" title="Network paths can't be opened here." aria-label="Open file">` +
    `${icon('#i-open')}</button></span>`
  )
}

/**
 * The shown HTML with {@link REMOVED_BACKSLASH} put back from the same words read as written.
 * Both readings hold the same text outside their tags but for those marks; anything else, or a
 * mark already in the shown HTML, leaves the shown HTML as it is.
 */
function withRemovedBackslashes(shown: string, written: string): string {
  if (shown.includes(REMOVED_BACKSLASH) || !written.includes(REMOVED_BACKSLASH)) return shown
  const text = written.replace(/<[^>]*>/g, '')
  let out = ''
  let at = 0
  for (let index = 0; index < shown.length; index += 1) {
    if (shown[index] === '<') {
      const close = shown.indexOf('>', index)
      if (close === -1) return shown
      out += shown.slice(index, close + 1)
      index = close
      continue
    }
    if (text[at] === REMOVED_BACKSLASH) out += text[at++]
    if (text[at] !== shown[index]) return shown
    out += text[at++]
  }
  return at === text.length ? out : shown
}

/**
 * Marks the paths main found in one message's rendered HTML. `known` is main's answer
 * for a text, undefined until it answers; `written` is the same message from
 * renderChatMarkdownAsWritten, so a drive path is looked up as written. With `bareNames`, a file of
 * the working folder named without a folder is marked too.
 */
export function markPathsIn(
  rendered: string,
  known: (text: string) => MessagePath | undefined,
  words: PathWords,
  written?: string,
  bareNames = false,
): string {
  const budget = budgetOf(bareNames)
  const writtenBudget = budgetOf(false)
  const whole = written === undefined ? rendered : withRemovedBackslashes(rendered, written)
  const shownAs = whole === rendered ? (text: string): string => text : asShown
  const read = withAmpersandsHeld(whole)
  const links = localLinksIn(read)
  const html = localSlotsIn(read, links)
  // Read before the walk below: both use the same patterns, which keep their place.
  const bare = new Set(bareNames ? pathsNamedIn(read, true) : [])
  const marked = markNamesIn(html, {
    pattern: A_RUN,
    boundary: NOTHING,
    mark: (run) => {
      const found = placedIn(run, budget, writtenBudget).sort(
        (a, b) => a.start - b.start || b.end - a.end,
      )
      let out = ''
      let end = 0
      for (const candidate of found) {
        if (candidate.start < end) continue
        const answer = known(candidate.path)
        if (!answer?.found) continue
        // A name on its own is a file of this computer's folder, never a server's.
        if (
          candidate.bare &&
          (answer.onServer || answer.kind !== 'file' || !bare.has(candidate.path))
        )
          continue
        const shown = shownAs(run.slice(candidate.start, candidate.end))
        out += run.slice(end, candidate.start) + pathMarkup(answer, words, shown)
        end = candidate.end
      }
      return out + run.slice(end)
    },
  })
  return withAmpersandsBack(shownAs(markLocalLinksIn(markWebLinksIn(marked), links, known, words)))
}

/** The attributes a web link's Copy and Open controls carry the address on. */
export const LINK_COPY_ATTRIBUTE = 'data-message-link-copy'
const LINK_ATTRIBUTE = 'data-message-link'

const A_WEB_ANCHOR = /<a href="(https?:\/\/[^"]*)"[^>]*>((?:(?!<a[\s>])[\s\S])*?)<\/a>/gi

/**
 * Every web link in a message: its text, which opens it, then Copy and Open. Anything that is not
 * http or https stays the link it is.
 */
function markWebLinksIn(html: string): string {
  return html.replace(
    A_WEB_ANCHOR,
    (_whole, href: string, label: string) =>
      `<span class="message-path message-web" data-kind="link">` +
      `<a class="message-path-text message-web-text" data-cy="message-link-text" ${PRESSABLE} title="${href}">${label}</a>` +
      `<button type="button" class="message-path-icon" data-cy="message-link-copy" ` +
      `${LINK_COPY_ATTRIBUTE}="${href}" title="Copy link" aria-label="Copy link">${icon('#i-copy')}</button>` +
      `<button type="button" class="message-path-icon" data-cy="message-link-open" ` +
      `${BESIDE_ITS_NAME} ${LINK_ATTRIBUTE}="${href}" title="Open link" aria-label="Open link">${icon('#i-open')}</button></span>`,
  )
}

/** A rendered link to a local path, with what its destination names. */
interface LocalLink {
  /** The complete renderer placeholder and link. */
  readonly markup: string
  /** The destination as written. */
  readonly path: string
  /** The link's visible content, as rendered HTML. */
  readonly label: string
}

/** Renderer placeholders delimit complete labels, independent of tags inside them. */
function localLinksIn(html: string): LocalLink[] {
  const links: LocalLink[] = []
  let at = 0
  while (links.length < MAX_MESSAGE_PATHS) {
    const start = html.indexOf(LOCAL_LINK_START, at)
    if (start === -1) break
    const keyEnd = html.indexOf('-->', start + LOCAL_LINK_START.length)
    if (keyEnd === -1) break
    const key = html.slice(start + LOCAL_LINK_START.length, keyEnd)
    at = keyEnd + 3
    if (key.length > MAX_MESSAGE_PATH_LENGTH * 9) continue
    let path: string
    try {
      path = decodeURIComponent(key)
    } catch {
      continue
    }
    if (!isLocalLinkPath(path) && !isNetworkPath(path)) continue
    const ending = `${LOCAL_LINK_END}${key}-->`
    const end = html.indexOf(ending, at)
    if (end === -1) continue
    const anchor = html.slice(at, end)
    at = end + ending.length
    if (!anchor.startsWith('<a ') || !anchor.endsWith('</a>')) continue
    const labelStart = anchor.indexOf('>') + 1
    if (labelStart === 0) continue
    links.push({ markup: html.slice(start, at), path, label: anchor.slice(labelStart, -4) })
  }
  return links
}

function localSlot(index: number): string {
  return `<a data-local-file-slot="${index}"></a>`
}

/** Keep whole labels out of every prose-path pass. */
function localSlotsIn(html: string, links: readonly LocalLink[]): string {
  let out = html
  links.forEach((link, index) => {
    out = out.replace(link.markup, () => localSlot(index))
  })
  return out
}

/** Labels name local links; their controls keep the destination. */
function markLocalLinksIn(
  html: string,
  links: readonly LocalLink[],
  known: (text: string) => MessagePath | undefined,
  words: PathWords,
): string {
  let out = html
  links.forEach((link, index) => {
    const network = isNetworkPath(link.path)
    const answer = network ? undefined : known(link.path)
    const caption = link.label.trim() === '' ? undefined : link.label
    out = out.replace(localSlot(index), () =>
      network
        ? networkPathMarkup(link.path, caption)
        : answer === undefined
          ? pendingPathMarkup(link.path, caption)
          : answer.found
            ? pathMarkup(answer, words, answer.absolute, caption)
            : pathText(escaped(link.path), escaped(link.path), caption),
    )
  })
  return out
}

interface InAMessage {
  closest(selector: string): InAMessage | null
  querySelector(selector: string): EventTarget | null
}

/** The name a press landed on, for a press that opens. */
export function namePressed(target: EventTarget | null): InAMessage | null {
  return (target as Partial<InAMessage> | null)?.closest?.(`[${NAME_ATTRIBUTE}]`) ?? null
}

/** Which control a click landed on, and the text it names; a name has it from the control beside it. */
export function pathClicked(
  target: EventTarget | null,
): { text: string; pressed: 'open' | 'copy'; link: boolean } | null {
  const linkCopied = markedValueAt(target, LINK_COPY_ATTRIBUTE)
  if (linkCopied !== null) return { text: linkCopied, pressed: 'copy', link: true }
  const linkOpened = markedValueAt(target, LINK_ATTRIBUTE)
  if (linkOpened !== null) return { text: linkOpened, pressed: 'open', link: true }
  const copied = markedValueAt(target, COPY_ATTRIBUTE)
  if (copied !== null) return { text: copied, pressed: 'copy', link: false }
  const beside = namePressed(target)
    ?.closest('.message-path')
    ?.querySelector(`[${PATH_ATTRIBUTE}], [${LINK_ATTRIBUTE}]`)
  if (beside) return pathClicked(beside)
  const opened = markedValueAt(target, PATH_ATTRIBUTE)
  return opened === null ? null : { text: opened, pressed: 'open', link: false }
}
