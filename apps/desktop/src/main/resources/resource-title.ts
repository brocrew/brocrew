import type { DocumentForm } from '../../shared/documents'
import { PIECE_TITLE_CHARS } from '../../shared/piece-called'
import type { OfferedFile } from './resources'

/**
 * 🔴 **D-026 · R2 — the most characters a title FOUND in a kept file's text holds**: a piece's own
 * bound ({@link PIECE_TITLE_CHARS}), counted as that bound is counted (`string.length`), because a
 * file's title is drawn where a piece's is — one line, beside a label — and a Markdown file's first
 * line can be all of {@link MAX_TEXT_RESOURCE_BYTES}. ⚑ A longer heading or `<title>` is cut and
 * ends in `…`, so the line says it was cut; ⛔ never inside a surrogate pair.
 *
 * ⚠️ **A name, the fallback, is kept whole**, so a title can be as long as a file's name, which the
 * file system bounds (255 UTF-16 code units on APFS, the unit `string.length` counts): a cut name
 * would read as a file nobody kept.
 */
export const RESOURCE_TITLE_CHARS = PIECE_TITLE_CHARS

/**
 * ⚑ **D-026 · R2 — how each form finds its title in its text** — exhaustive over
 * {@link DocumentForm}, {@link CONTENT_OF_FORM}'s idiom, so a new form does not compile until
 * somebody says how it is titled. ⚑ `null`: a form with no text to look in, titled by its name.
 */
const TITLE_OF_FORM: Readonly<Record<DocumentForm, ((text: string) => string | null) | null>> = {
  markdown: markdownTitle,
  page: pageTitle,
  image: null,
  pdf: null,
  file: null,
}

/**
 * 🔴 **D-026 · R2 — a kept file's title, taken from the bytes in hand as it is kept** (`keptFor`),
 * so no agent does anything for it and no tool argument carries it:
 *
 *  - **a Markdown file**: the `title:` of its front matter, else its first `# ` heading outside a
 *    fenced code block ({@link markdownTitle});
 *  - **a page**: the text of its `<title>` ({@link pageTitle});
 *  - **anything else, no heading, or an empty one**: its name — never cut, since a name is one path
 *    segment and is what the rule falls back to.
 *
 * ⚑ A title found is capped at {@link RESOURCE_TITLE_CHARS}. ⚠️ The bytes were decoded fatally
 * when they were offered ({@link readOfferedResource}), so this decode substitutes nothing, and it
 * drops a leading byte order mark (`TextDecoder`'s default), which `Buffer.toString` would keep in
 * front of a first `#`.
 */
export function resourceTitle(file: Pick<OfferedFile, 'name' | 'form' | 'bytes'>): string {
  return titleBy(TITLE_OF_FORM[file.form], file)
}

/**
 * ⚑ **F046 — the title the reader gave before it read a front matter**: a Markdown file's first
 * `# ` heading, else its name — {@link resourceTitle} without {@link frontMatterTitle}, the same
 * cap, every other form as it is. ⚑ What `RuntimeHost.titleTheOlderFiles` compares a stored title
 * with: a title equal to it was the reader's, from these bytes, and is the reader's to replace.
 */
export function resourceTitleBeforeFrontMatter(
  file: Pick<OfferedFile, 'name' | 'form' | 'bytes'>,
): string {
  return titleBy(file.form === 'markdown' ? markdownHeading : TITLE_OF_FORM[file.form], file)
}

/** A title by `titleOf` from the file's text, capped — or its name, when `titleOf` finds none. */
function titleBy(
  titleOf: ((text: string) => string | null) | null,
  file: Pick<OfferedFile, 'name' | 'bytes'>,
): string {
  const found = titleOf === null ? null : titleOf(new TextDecoder('utf-8').decode(file.bytes))
  return found === null ? file.name : cappedTitle(found)
}

/** ⚑ {@link RESOURCE_TITLE_CHARS} at most, a cut one ending in `…`, never half a surrogate pair. */
function cappedTitle(title: string): string {
  if (title.length <= RESOURCE_TITLE_CHARS) return title
  let end = RESOURCE_TITLE_CHARS - 1
  const last = title.charCodeAt(end - 1)
  if (last >= 0xd800 && last <= 0xdbff) end -= 1
  return `${title.slice(0, end)}…`
}

/**
 * ⚑ **F046 — a Markdown file's front matter `title:` first** ({@link frontMatterTitle}): a file
 * that names itself there is called what it says, not by the first heading of its body. ⚑ **D-026 ·
 * R2 — else its first level-1 heading**, or `null` when it has none or the first one is empty (R2:
 * *the first `# ` line*, so a second is never looked for) — the first one the viewer draws
 * (`renderer/src/lib/markdown.ts`, CommonMark):
 *
 *  - ⛔ **A fenced code block is passed over** — three or more backticks or tildes, up to three
 *    spaces in, closed by a run of the same character at least as long; an unclosed one runs to the
 *    end. ⚠️ A backtick run with another backtick after it on its line opens none: CommonMark lets no
 *    backtick into a backtick fence's info string, so the line is inline code.
 *  - ⚠️ **The heading is looked for as the viewer draws the file**, which knows no front matter: a
 *    first `---` is a rule and a `# ` line after it a heading — so with no `title:` in front
 *    matter, that heading is the title.
 *  - ⚑ **A heading is `#` then a space or tab, or `#` alone**, up to three spaces in (what the
 *    viewer draws as a first-level heading); four spaces is code, and `#Title` or `## x` is not one.
 *  - ⚑ Its text is trimmed and a closing run of `#` dropped when a space or tab stands before it,
 *    so `# Title ##` is `Title` and `# Learn C#` keeps its `C#`. Inline Markdown is kept as written.
 *
 * ⛔ **Linear in the text**: the closing run is found by walking back, never by a regex that would
 * backtrack over a long run of spaces (measured: 10.7 s for 50,000 of them).
 */
function markdownTitle(text: string): string | null {
  const lines = text.split(/\r\n|\r|\n/)
  return frontMatterTitle(lines) ?? firstHeading(lines)
}

/** ⚑ The first level-1 heading of {@link markdownTitle}'s rule, alone: no front matter is read. */
function markdownHeading(text: string): string | null {
  return firstHeading(text.split(/\r\n|\r|\n/))
}

/** ⚑ The first level-1 heading among `lines`, by {@link markdownTitle}'s rule. */
function firstHeading(lines: readonly string[]): string | null {
  let fence: string | null = null
  for (const line of lines) {
    if (fence !== null) {
      const closing = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line)?.[1]
      if (closing !== undefined && closing[0] === fence[0] && closing.length >= fence.length) {
        fence = null
      }
      continue
    }
    const opening = /^ {0,3}(`{3,}(?=[^`]*$)|~{3,})/.exec(line)?.[1]
    if (opening !== undefined) {
      fence = opening
      continue
    }
    const heading = /^ {0,3}#(?:[ \t]+(.*))?$/s.exec(line)
    if (heading === null) continue
    const said = (heading[1] ?? '').trimEnd()
    let end = said.length
    while (end > 0 && said[end - 1] === '#') end -= 1
    const kept =
      end === 0 || said[end - 1] === ' ' || said[end - 1] === '\t' ? said.slice(0, end) : said
    return kept.trim() || null
  }
  return null
}

/**
 * ⚑ **F085 — an unindented line that opens a YAML key**: a key, then `:` and a space, a tab or the
 * end of the line. ⚑ **The key may hold spaces** (`range checked: …` is a YAML key, and a front
 * matter with one used to be read as no front matter at all), and a colon not followed by a space
 * (`at 10:30: …`); or it is quoted, `"…"` (with `\"`) or `'…'` (with `''`).
 *
 * ⚑ **What it still refuses**, which is what keeps a rule followed by prose from being read as
 * YAML: a line with no `: ` in it (*"This file opens with a rule."*), and one that opens the way no
 * plain YAML key can — with a quote it never closes, `#`, `:`, a list item's `- `, `? `, or one of
 * YAML's indicators (`[ ] { } , & * ! | > % @` and a backtick). ⚠️ A block whose every line is
 * prose with a `: ` in it reads as YAML; it must also open the file with `---` and be closed by
 * `---` or `...`, which prose rarely is. ⛔ **Linear in the line**: each character of a plain key is
 * taken by exactly one of its two branches, and a space before the colon belongs to the key, so a
 * long run of spaces with no colon after it is not backtracked over.
 */
const YAML_KEY =
  /^(?:(?![-?][ \t])[^\s#:'"[\]{},&*!|>%@`](?:[^:]|:(?![ \t]|$))*|(?:"(?:[^"\\]|\\.)*"|'(?:[^']|'')*')[ \t]*):(?:[ \t]|$)/

/**
 * ⚑ **F046 — the `title:` of a Markdown file's front matter**, or `null` when it has none, or it is
 * empty, or the file has no front matter: a first line `---` and a later one `---` or `...` closing
 * it — an unclosed one is no front matter. ⚑ **A top-level key only** (`title:` at the start of its
 * line), its value trimmed; a quoted one unquoted ({@link quotedValue}: `"…"` with `\"` and `\\`,
 * `'…'` with `''`), everything inside its quotes kept, `#` included; an unquoted one ends before a
 * ` #` comment. ⚠️ A block scalar (`|`, `>`) is not read: no title.
 */
function frontMatterTitle(lines: readonly string[]): string | null {
  if (!/^---[ \t]*$/.test(lines[0] ?? '')) return null
  const close = lines.findIndex((line, at) => at > 0 && /^(?:---|\.\.\.)[ \t]*$/.test(line))
  if (close === -1) return null
  const block = lines.slice(1, close)
  // ⚠️ **Front matter only when it reads as YAML keys**: every unindented line that is not blank or
  // a comment is a `key:` ({@link YAML_KEY}) — else the first `---` was a rule, and the heading
  // after it the title.
  const isYaml = block.every(
    (line) => /^[ \t]/.test(line) || /^\s*(?:#.*)?$/.test(line) || YAML_KEY.test(line),
  )
  if (!isYaml) return null
  for (const line of block) {
    const said = /^title:(?:[ \t](.*))?$/.exec(line)
    if (said === null) continue
    const raw = (said[1] ?? '').trim()
    const quoted = quotedValue(raw)
    if (quoted !== null) return quoted.trim() || null
    // ⚑ A ` #` comment ends an unquoted value — and a value that is only a comment is no value.
    const comment = raw.search(/(?:^|[ \t])#/)
    const value = (comment === -1 ? raw : raw.slice(0, comment)).trim()
    // ⚑ A block scalar is not read, and YAML's own words for nothing are no title.
    if (/^[|>]/.test(value) || value === '~' || value === 'null') return null
    return value || null
  }
  return null
}

/**
 * ⚑ **A quoted front-matter value, unquoted** — everything up to its own closing quote, `#`
 * included: in `"…"` a `\"` is a quote and a `\\` a backslash (any other backslash is kept as
 * written); in `'…'` a `''` is a quote. ⚑ Only blanks or a ` #` comment may follow the closing
 * quote. ⚠️ `null` when the value is not quoted, its quote never closes, or something else follows
 * it — then it is read as an unquoted value.
 */
function quotedValue(raw: string): string | null {
  const quote = raw[0]
  if (quote !== '"' && quote !== "'") return null
  let inside = ''
  for (let at = 1; at < raw.length; at += 1) {
    const char = raw[at]
    const next = raw[at + 1]
    if (quote === '"' && char === '\\' && (next === '"' || next === '\\')) {
      inside += next
      at += 1
    } else if (char === quote && quote === "'" && next === "'") {
      inside += "'"
      at += 1
    } else if (char === quote) {
      return /^(?:[ \t]+#.*)?[ \t]*$/.test(raw.slice(at + 1)) ? inside : null
    } else {
      inside += char
    }
  }
  return null
}

/**
 * ⚑ **D-026 · R2 — the text of a page's `<title>`**, its whitespace collapsed to single spaces and
 * the common entities decoded ({@link decodeEntities}), or `null` when it has none or it is empty.
 *
 * ⚑ **The first `<title>` a browser would make the page's** (`document.title`), read in one pass
 * from the start, passing over what cannot hold it:
 *
 *  - a comment, `<!--` to the next `-->` (`<!-->` included) — ⚠️ an unclosed one runs to the end;
 *  - a `<script>`'s or a `<style>`'s text, to its closing tag — text, never an element;
 *  - an `<svg>` or a `<math>`, to the closing tag that matches it — a `<title>` in a drawing is its
 *    tooltip, never the page's.
 *
 * ⚠️ `<titles>` is not a title; an unclosed `<title>` gives none, and so does anything above left
 * unclosed. The rarer raw text (`<textarea>`, `<noscript>`, a `<template>`'s) is read as markup. ⛔
 * **Linear in the text**: each search starts where the last one ended.
 */
function pageTitle(text: string): string | null {
  const markup = /<!--|<(title|script|style|svg|math)(?=[\s/>])/gi
  for (let found = markup.exec(text); found !== null; found = markup.exec(text)) {
    const name = found[1]?.toLowerCase()
    if (name === 'title') return titleText(text, found.index)
    const ends =
      name === undefined
        ? commentEnds(text, found.index)
        : name === 'script' || name === 'style'
          ? rawTextEnds(text, name, markup.lastIndex)
          : drawingEnds(text, name, found.index)
    if (ends < 0) return null
    markup.lastIndex = ends
  }
  return null
}

/** ⚑ The text of the `<title>` opened at `at`, as {@link pageTitle} gives it — `null` if unclosed. */
function titleText(text: string, at: number): string | null {
  const tagEnds = text.indexOf('>', at)
  if (tagEnds < 0) return null
  const closing = /<\/title\s*>/gi
  closing.lastIndex = tagEnds + 1
  const closed = closing.exec(text)
  if (closed === null) return null
  return (
    decodeEntities(text.slice(tagEnds + 1, closed.index))
      .replace(/\s+/g, ' ')
      .trim() || null
  )
}

/** ⚑ Just past the comment opened at `at`, or `-1` if it is never closed. */
function commentEnds(text: string, at: number): number {
  const closes = text.indexOf('-->', at + 2)
  return closes < 0 ? -1 : closes + 3
}

/** ⚑ Just past the `</name>` that closes a script's or a style's text, looked for from `from`. */
function rawTextEnds(text: string, name: string, from: number): number {
  const closing = new RegExp(`</${name}(?=[\\s/>])`, 'gi')
  closing.lastIndex = from
  const closed = closing.exec(text)
  if (closed === null) return -1
  const tagEnds = text.indexOf('>', closed.index)
  return tagEnds < 0 ? -1 : tagEnds + 1
}

/**
 * ⚑ Just past the closing tag that matches the `<svg>` or `<math>` opened at `at`, counting the ones
 * nested in it — ⚠️ a self-closed one (`<svg/>`) holds nothing, and ends at its own tag.
 */
function drawingEnds(text: string, name: string, at: number): number {
  const tags = new RegExp(`<(/?)${name}(?=[\\s/>])`, 'gi')
  tags.lastIndex = at
  let depth = 0
  for (let tag = tags.exec(text); tag !== null; tag = tags.exec(text)) {
    const tagEnds = text.indexOf('>', tag.index)
    if (tagEnds < 0) return -1
    if (tag[1] === '/') depth -= 1
    else if (text[tagEnds - 1] !== '/') depth += 1
    if (depth === 0) return tagEnds + 1
    tags.lastIndex = tagEnds + 1
  }
  return -1
}

/**
 * ⚑ **The named entities a title is decoded from** — markup's own, the no-break space, and the
 * typographic ones a title is written with (dashes, quotes, the ellipsis, the dots and the marks);
 * any other name stays as it was written.
 */
const NAMED_ENTITIES: ReadonlyMap<string, string> = new Map([
  ['amp', '&'],
  ['lt', '<'],
  ['gt', '>'],
  ['quot', '"'],
  ['apos', "'"],
  ['nbsp', ' '],
  ['mdash', '—'],
  ['ndash', '–'],
  ['hellip', '…'],
  ['middot', '·'],
  ['bull', '•'],
  ['lsquo', '‘'],
  ['rsquo', '’'],
  ['ldquo', '“'],
  ['rdquo', '”'],
  ['laquo', '«'],
  ['raquo', '»'],
  ['copy', '©'],
  ['reg', '®'],
  ['trade', '™'],
])

/**
 * ⚑ **The common entities, in ONE pass** — so `&amp;lt;` reads `&lt;` and no further. A numeric one
 * is decoded when it names a Unicode scalar value (above 0, at most `0x10FFFF`, not a surrogate);
 * anything else stays as written.
 */
function decodeEntities(text: string): string {
  return text.replace(/&(#[0-9]{1,7}|#[xX][0-9a-fA-F]{1,6}|[a-zA-Z]+);/g, (whole, body: string) => {
    if (!body.startsWith('#')) return NAMED_ENTITIES.get(body) ?? whole
    const hex = body[1] === 'x' || body[1] === 'X'
    const code = Number.parseInt(body.slice(hex ? 2 : 1), hex ? 16 : 10)
    return code > 0 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff)
      ? String.fromCodePoint(code)
      : whole
  })
}
